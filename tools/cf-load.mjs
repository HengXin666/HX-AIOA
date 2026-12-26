#!/usr/bin/env node
// ev 写入满载模型 (#22110 A): 用计量快照标定每个入口的乘数, 按可改的满载参数重算行/天。
//   node tools/cf-load.mjs [--snap 快照.json] [--hour 19] [--set P=20,R=3,C=10,M=120,topics=10,mails=30] [--json] [--check]
// 快照是 `hxaioa ctx cf --json` 的子集 (只留 ev 的写语句与入口次数), 新的一天用 --snap 换
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const HOURS = 24;
const PCT = 100;
const KEYS = ["P", "R", "C", "M", "topics", "mails"];
const DRIVER_OF = { C: "clients", M: "messages", topics: "topics", mails: "mails" };

const readJson = (p) => JSON.parse(readFileSync(join(ROOT, p), "utf8"));
const arg = (k) => {
  const i = process.argv.indexOf(k);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const fmt = (n) => Math.round(n).toLocaleString("en-US");
const pct = (a, b) => `${((a / b) * PCT).toFixed(1)}%`;

// 一个小时里各入口 INSERT INTO ev 写的行, 按模型的 match 归到第一个命中的入口
export function bucket(model, hour) {
  const ins = new RegExp(model.insertStmt);
  const out = Object.fromEntries(model.entries.map((e) => [e.id, { n: 0, w: 0 }]));
  for (const r of hour.rows) {
    if (!ins.test(r.stmt)) continue;
    const e = model.entries.find((x) => new RegExp(x.match).test(r.entry));
    out[e.id].n += r.n;
    out[e.id].w += r.w;
  }
  return out;
}

// 驱动量: 从计量行 (entry + stmt 的 n 或 w) 或入口次数里取
export function drivers(model, hour) {
  const out = {};
  for (const [k, d] of Object.entries(model.drivers)) {
    const f = d.from;
    if (f.entries) {
      const re = new RegExp(f.entries);
      out[k] = Object.entries(hour.entries ?? {}).reduce((s, [e, n]) => (re.test(e) ? s + n : s), 0);
      continue;
    }
    const er = new RegExp(f.entry);
    const sr = new RegExp(f.stmt);
    out[k] = hour.rows.filter((r) => er.test(r.entry) && sr.test(r.stmt)).reduce((s, r) => s + r[f.field], 0);
  }
  return out;
}

// 乘数: 每个驱动单位每小时写几行; changes 里的改动 (如 #1568) 按 每单位插几次 × 标定的每次插入行数 换算
export function calibrate(model, hour, { after = true, only = null } = {}) {
  const b = bucket(model, hour);
  const d = drivers(model, hour);
  const per = {};
  for (const e of model.entries) {
    const units = d[e.driver];
    if (!units) throw new Error(`标定小时里驱动 ${e.driver} 为 0, 换一个小时 (--hour)`);
    const ch = after ? model.changes.find((c) => c.entry === e.id && (!only || only.includes(c.ref))) : null;
    const rowsPerInsert = b[e.id].n ? b[e.id].w / b[e.id].n : 0;
    per[e.id] = ch ? (ch.insertsPerUnit * rowsPerInsert) : b[e.id].w / units;
  }
  return { per, drivers: d, bucket: b };
}

// 满载参数 -> 驱动量; null 沿用标定值, R 缺省时 = 标定回合 / P
export function loadOf(params, cal, set = {}) {
  const v = { ...params.full, ...set };
  const P = v.P ?? params.calibP;
  const R = v.R ?? cal.turns / params.calibP;
  const out = { turns: P * R };
  for (const [k, d] of Object.entries(DRIVER_OF)) out[d] = v[k] ?? cal[d];
  return { load: out, shown: { P, R, C: out.clients, M: out.messages, topics: out.topics, mails: out.mails } };
}

export function table(model, per, load) {
  const rows = model.entries.map((e) => ({ id: e.id, label: e.label, driver: e.driver, perUnit: per[e.id], units: load[e.driver], day: per[e.id] * load[e.driver] * HOURS }));
  const total = rows.reduce((s, r) => s + r.day, 0);
  return { rows, total };
}

function parseSet(s) {
  const out = {};
  for (const kv of (s ?? "").split(",").filter(Boolean)) {
    const [k, v] = kv.split("=");
    if (!KEYS.includes(k)) throw new Error(`不认识的参数 ${k}, 可改: ${KEYS.join(" ")}`);
    out[k] = Number(v);
  }
  return out;
}

function check(model, snap) {
  const hour = snap.hours[model.calib.hour];
  const before = calibrate(model, hour, { after: false });
  const after = calibrate(model, hour, { only: model.refs.afterChanges });
  const sum = (c) => Object.entries(c.per).reduce((s, [id, x]) => s + x * c.drivers[model.entries.find((e) => e.id === id).driver], 0);
  const cases = [
    ["改前峰值小时", sum(before), model.refs.beforeHour],
    ["改前满载/天", sum(before) * HOURS, model.refs.beforeDay],
    ["#1568 后满载/天", sum(after) * HOURS, model.refs.afterDay],
  ];
  let ok = true;
  for (const [name, got, ref] of cases) {
    const err = Math.abs(got - ref) / ref;
    if (err > model.tolerance) ok = false;
    console.log(`${err > model.tolerance ? "不过" : "通过"} ${name}: 模型 ${fmt(got)} / #1567 ${fmt(ref)}, 误差 ${(err * PCT).toFixed(2)}%`);
  }
  if (!ok) process.exit(1);
}

function main() {
  const model = readJson("tools/cf-load-model.json");
  const params = readJson("tools/cf-load-params.json");
  const snap = readJson(arg("--snap") ?? model.calib.snap);
  if (process.argv.includes("--check")) return check(model, snap);
  const hour = snap.hours[Number(arg("--hour") ?? model.calib.hour)];
  const cal = calibrate(model, hour);
  const { load, shown } = loadOf(params, cal.drivers, parseSet(arg("--set")));
  const t = table(model, cal.per, load);
  const unit = Object.fromEntries(Object.keys(model.drivers).map((d) => [d, model.entries.filter((e) => e.driver === d).reduce((s, e) => s + cal.per[e.id], 0) * HOURS]));
  if (process.argv.includes("--json")) return console.log(JSON.stringify({ params: shown, calib: cal.drivers, ...t, perUnitDay: unit }, null, 2));
  console.log(`满载参数: ${Object.entries(shown).map(([k, v]) => `${k}=${+v.toFixed(2)}`).join(" ")} (标定 ${new Date(hour.at).toISOString().slice(0, 13)}:00 UTC)`);
  console.log("入口 | 驱动 | 每单位行/小时 | 单位/小时 | 行/天 | 占比");
  for (const r of [...t.rows].sort((a, b) => b.day - a.day)) console.log(`${r.label} | ${r.driver} | ${r.perUnit.toFixed(2)} | ${+r.units.toFixed(2)} | ${fmt(r.day)} | ${pct(r.day, t.total)}`);
  console.log(`合计 ${fmt(t.total)} 行/天, 红线 ${fmt(model.redLine)} 的 ${pct(t.total, model.redLine)}`);
  console.log(`每多 1 个单位每天多写: ${Object.entries(unit).map(([d, x]) => `${model.drivers[d].label.split(" ")[0]} +${fmt(x)}`).join(", ")}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
