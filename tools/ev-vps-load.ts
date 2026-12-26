#!/usr/bin/env node
// ev 存 VPS 的满载压测 (#1649): 按 cf-load.mjs 的满载模型 (各入口 INSERT INTO ev 行/天), 把一天的写经 store.ev.* 真跑一遍,
// 数 CF 的库写了几行 ev。三种: 不启用插件 (纯 CF), 启用并指向本机起的 ev-store (services/ev-store 子进程), 同上但 VPS 断开 --cut 小时再恢复。
//   node --import tsx tools/ev-vps-load.ts [--cut 1] [--only off|on|cut] [--json]
// 每个入口的一行插入 = 一次 store.ev.put; 回合类入口 (turns) 每次插入后再原地改正文一次 (rewriteGoing), 同 #1342 进行中一步; 同一小时内并发 BATCH 条, 同 Hub 并发请求
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Envelope } from "@hx-aioa/protocol";
import type { ChainAspect } from "../server/src/aop/run";
import type { Core } from "../server/src/core";
import { EvVps } from "../server/src/ev-vps/vps";
import { EventStore } from "../server/src/store";
import { EvStore } from "../server/src/store-ev";
import { memSql } from "../server/test/sql";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const HOURS = 24;
const BATCH = 25;
const TOKEN = "l".repeat(40);
const arg = (k: string) => {
  const i = process.argv.indexOf(k);
  return i > 0 ? process.argv[i + 1] : undefined;
};

type Entry = { id: string; driver: string; day: number };
type Meter = { ins: number; upd: number; del: number };

/** 满载模型各入口的行/天 (与 cf-load.mjs 同一份标定)。 */
function model(): Entry[] {
  const out = execFileSync(process.execPath, [join(ROOT, "tools/cf-load.mjs"), "--json"], { encoding: "utf8" });
  return (JSON.parse(out).rows as { id: string; driver: string; day: number }[]).map((r) => ({ id: r.id, driver: r.driver, day: Math.round(r.day) }));
}

/** CF 的库: 数 ev 表的插入, 改, 删各几行 (插件自己的表不算)。 */
function cfSql() {
  const sql = memSql();
  const m: Meter = { ins: 0, upd: 0, del: 0 };
  const exec = sql.exec.bind(sql);
  (sql as { exec: unknown }).exec = (q: string, ...b: unknown[]) => {
    const r = exec(q, ...b);
    if (/p_ev_/.test(q)) return r;
    const n = r.rowsWritten || (/\breturning\b/i.test(q) ? r.toArray().length : 0);
    if (/^\s*insert\s+(or\s+\w+\s+)?into\s+ev\b/i.test(q)) m.ins += n;
    else if (/^\s*update\s+ev\b/i.test(q)) m.upd += n;
    else if (/^\s*delete\s+from\s+ev\b/i.test(q)) m.del += n;
    return r;
  };
  return { sql, m };
}

/** Hub 一侧, 同 server/test/ev-vps.test.ts: CF 的 EventStore + 门面, 链上只有 ev-vps 插件 (base 为空就不启用)。 */
function hub(base: string | null) {
  const cf = cfSql();
  const net = { cut: false };
  const f = (async (url: string, init?: RequestInit) => {
    if (net.cut) throw new Error("连接被拒");
    return fetch(url, init);
  }) as typeof fetch;
  let vps: EvVps | null = null;
  const core = {
    users: { get: () => null, ownerId: () => "u1" },
    l2a: { aspects: (p: string): ChainAspect[] => (p.startsWith("store.ev.") && vps ? [{ plugin: "hengxin666.ev-vps", run: (x: unknown, next: () => Promise<unknown>) => vps!.run(p as never, x as never, next as never) }] : []) },
  } as unknown as Core;
  const store = new EvStore(new EventStore(cf.sql, (fn) => fn()), () => core);
  (core as { store: EvStore }).store = store;
  const ctx = { id: "hengxin666.ev-vps", sql: cf.sql, core: () => core, fetch: f, table: (n: string) => `p_ev_${n}` };
  if (base) vps = new EvVps(ctx as never, base, TOKEN);
  return { store, cf, net };
}

let n = 0;
const ev = (entry: Entry, at: number): Envelope => {
  n += 1;
  const id = `${entry.id}-${n}`;
  const card = entry.driver === "turns" ? { dedupeKey: `turn:${id}`, data: { title: "回合", severity: "normal", card: { state: "going", parts: [{ type: "markdown", text: "第一段" }] } } } : { data: { title: `消息 ${n}`, severity: "normal" } };
  return { id, seq: 0, ts: at, kind: "event", channel: `g${n % 7}`, source: { id: "user:u1", name: "u1", type: "user" }, priority: "happening", ...card } as unknown as Envelope;
};

/** 一天的写: 每小时每个入口 day/24 行, 均匀摊开; cut 是断开的小时 [起, 止)。 */
async function day(store: EvStore, entries: Entry[], net: { cut: boolean }, cut: [number, number] | null, clock: { at: number; skew: (ms: number) => void }, wrote: Map<string, number>): Promise<void> {
  for (let h = 0; h < HOURS; h++) {
    net.cut = !!cut && h >= cut[0] && h < cut[1];
    clock.at = h * 3_600_000;
    clock.skew(clock.at); // 模拟的一小时远大于重试间隔: 恢复后这一小时的第一次写就回灌
    const jobs: (() => Promise<unknown>)[] = [];
    for (const e of entries) {
      const per = Math.floor(e.day / HOURS) + (h < e.day % HOURS ? 1 : 0);
      for (let i = 0; i < per; i++)
        jobs.push(async () => {
          const saved = await store.put(ev(e, clock.at), clock.at);
          if (net.cut) wrote.set(saved.id, saved.seq);
          if (e.driver === "turns") await store.rewriteGoing({ ...saved, data: { ...saved.data, card: { state: "going", parts: [{ type: "markdown", text: "第二段" }] } } } as Envelope);
        });
    }
    for (let i = 0; i < jobs.length; i += BATCH) await Promise.all(jobs.slice(i, i + BATCH).map((j) => j()));
  }
  net.cut = false;
}

/** 起本机 ev-store (services/ev-store/src/main.ts), 等它监听。 */
async function evStore(): Promise<{ base: string; db: () => DatabaseSync; stop: () => void }> {
  const dir = mkdtempSync(join(tmpdir(), "ev-store-load-"));
  const port = 19000 + Math.floor(Math.random() * 1000);
  const p = spawn(process.execPath, ["--import", "tsx", join(ROOT, "services/ev-store/src/main.ts")], { env: { ...process.env, EV_STORE_TOKEN: TOKEN, EV_STORE_DIR: dir, EV_STORE_PORT: String(port), EV_STORE_HOST: "127.0.0.1" }, stdio: ["ignore", "pipe", "inherit"] });
  await new Promise<void>((ok, no) => {
    p.stdout!.on("data", (b: Buffer) => b.toString().includes("监听") && ok());
    p.once("exit", (c) => no(new Error(`ev-store 退出 ${c}`)));
  });
  return { base: `http://127.0.0.1:${port}`, db: () => new DatabaseSync(join(dir, "main.db")), stop: () => (p.kill(), rmSync(dir, { recursive: true, force: true })) };
}

async function run(kind: "off" | "on" | "cut", entries: Entry[], cutHours: number) {
  const svc = kind === "off" ? null : await evStore();
  const realNow = Date.now;
  let skew = 0;
  const clock = { at: 0, skew: (ms: number) => (skew = ms) };
  Date.now = () => realNow() + skew;
  try {
    const h = hub(svc?.base ?? null);
    const t0 = realNow();
    const cut: [number, number] | null = kind === "cut" ? [12, 12 + cutHours] : null;
    const wrote = new Map<string, number>();
    await day(h.store, entries, h.net, cut, clock, wrote);
    const left = (await h.store.local("store.ev.since", { seq: 0, limit: 10 })).evs.length;
    const head = await h.store.head();
    // VPS 上的行: 条数, id 不重, 断开期写的每一条都按原 seq 在
    const vps = svc ? (() => {
      const db = svc.db();
      const c = db.prepare("SELECT COUNT(*) AS n, COUNT(DISTINCT id) AS ids, MAX(seq) AS top FROM ev").get() as { n: number; ids: number; top: number };
      const at = db.prepare("SELECT seq FROM ev WHERE id = ?");
      const moved = [...wrote].filter(([id, seq]) => (at.get(id) as { seq: number } | undefined)?.seq !== seq).length;
      db.close();
      return { rows: c.n, ids: c.ids, top: c.top, cutRows: wrote.size, cutSeqMismatch: moved };
    })() : null;
    return { kind, ms: realNow() - t0, cf: h.cf.m, cfLeft: left, head, vps };
  } finally {
    Date.now = realNow;
    svc?.stop();
  }
}

async function main() {
  const entries = model();
  const want = entries.reduce((s, e) => s + e.day, 0);
  const cutHours = Number(arg("--cut") ?? 1);
  const only = arg("--only");
  const kinds = (only ? [only] : ["off", "on", "cut"]) as ("off" | "on" | "cut")[];
  const out = [];
  for (const k of kinds) out.push(await run(k, entries, cutHours));
  if (process.argv.includes("--json")) return console.log(JSON.stringify({ model: want, cutHours, runs: out }, null, 2));
  console.log(`满载模型 ${want.toLocaleString("en-US")} 行插入/天 (tools/cf-load.mjs, 标定 2026-12-25); 断开 ${cutHours} 小时`);
  console.log("场景 | CF 插入 ev | CF 改 ev | CF 删 ev | CF ev 行写合计 | 回灌后 CF 剩 | 头号 | VPS 行 (id 不重) | 断开期行 / seq 不符 | 用时");
  const name = { off: "不启用 (纯 CF)", on: "启用, VPS 通", cut: `启用, 断开 ${cutHours} 小时后恢复` };
  for (const r of out) console.log(`${name[r.kind]} | ${r.cf.ins} | ${r.cf.upd} | ${r.cf.del} | ${r.cf.ins + r.cf.upd + r.cf.del} | ${r.kind === "off" ? "-" : r.cfLeft} | ${r.head} | ${r.vps ? `${r.vps.rows} (${r.vps.ids})` : "-"} | ${r.vps ? `${r.vps.cutRows} / ${r.vps.cutSeqMismatch}` : "-"} | ${(r.ms / 1000).toFixed(1)}s`);
}

void main();
