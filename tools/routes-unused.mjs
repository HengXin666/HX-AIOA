#!/usr/bin/env node
// 死接口先计量再删 (#1193): 巡检尺子静态找出的候选 (零调用方 + 只有 e2e 调用) 对上线上跨天入口记录 (ctx cf 的 sql.seen),
// 量满 7 天零调用的才标 "可删"; 有调用的留着并写最后一天。静态分析看不到仓外调用方 (hxoad, 云 Agent 网关, webhook), 所以以线上计量为准。
// 用法: hxaioa ctx cf --json > cf.json && node tools/routes-unused.mjs cf.json [--days 7] [--json] | --self-test
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const DAY_MS = 86_400_000;

/** 候选对上入口记录; today 为 YYYY-MM-DD。返回每条候选的结论, 先可删, 再等, 再有调用。 */
export function judge(cands, seen, today, need = 7) {
  const by = new Map();
  for (const [k, v] of Object.entries(seen?.entries ?? {})) {
    const key = k.replace(/^\[[^\]]*\] /, "");
    const o = by.get(key);
    by.set(key, { n: (o?.n ?? 0) + v.n, last: o && o.last > v.last ? o.last : v.last });
  }
  const days = seen?.since ? Math.floor((Date.parse(today) - Date.parse(seen.since)) / DAY_MS) + 1 : 0;
  const rank = { 可删: 0, 再等: 1, 有调用: 2 };
  return cands
    .map((c) => {
      const hit = by.get(c.route);
      const verdict = hit ? "有调用" : days >= need ? "可删" : "再等";
      return { ...c, n: hit?.n ?? 0, last: hit?.last ?? "", days, verdict, wait: hit || days >= need ? 0 : need - days };
    })
    .sort((a, b) => rank[a.verdict] - rank[b.verdict] || a.route.localeCompare(b.route));
}

function candidates() {
  const out = execFileSync("node", ["tools/arch-patrol.mjs", "--json"], { encoding: "utf8", maxBuffer: 1 << 26 });
  const j = JSON.parse(out);
  const r = (j.metrics ?? j).routes;
  const pick = (kind) => (r[kind]?.items ?? []).map((s) => ({ route: s.split(" ").slice(0, 2).join(" "), at: s.split(" ")[2] ?? "", kind: kind === "dead" ? "零调用方" : "只有 e2e" }));
  return [...pick("dead"), ...pick("e2eOnly")];
}

function selfTest() {
  const c = [{ route: "GET /a", kind: "零调用方" }, { route: "GET /b", kind: "只有 e2e" }, { route: "POST /c", kind: "零调用方" }];
  const seen = { since: "2026-12-20", entries: { "GET /b": { last: "2026-12-22", n: 3 }, "[u_x] GET /b": { last: "2026-12-23", n: 1 } } };
  const a = judge(c, seen, "2026-12-26");
  const b = judge(c, seen, "2026-12-23");
  const ok = a[0].verdict === "可删" && a[0].days === 7 && a.find((x) => x.route === "GET /b").n === 4 && a.find((x) => x.route === "GET /b").last === "2026-12-23" && b[0].verdict === "再等" && b[0].wait === 3 && judge(c, null, "2026-12-23").every((x) => x.verdict === "再等" && x.wait === 7);
  console.log(ok ? "routes-unused 自测通过" : `routes-unused 自测失败: ${JSON.stringify({ a, b })}`);
  process.exit(ok ? 0 : 1);
}

if (process.argv.includes("--self-test")) selfTest();
const file = process.argv.slice(2).find((a) => !a.startsWith("--") && !/^\d+$/.test(a));
if (!file) {
  console.error("用法: hxaioa ctx cf --json > cf.json && node tools/routes-unused.mjs cf.json [--days 7] [--json]");
  process.exit(2);
}
const di = process.argv.indexOf("--days");
const need = di > 0 ? Number(process.argv[di + 1]) : 7;
const cf = JSON.parse(readFileSync(file, "utf8"));
const seen = cf.sql?.seen ?? null;
const today = cf.sql?.day ?? new Date().toISOString().slice(0, 10);
const rows = judge(candidates(), seen, today, need);
if (process.argv.includes("--json")) {
  console.log(JSON.stringify(rows, null, 2));
  process.exit(0);
}
const count = (v) => rows.filter((r) => r.verdict === v).length;
console.log(`候选 ${rows.length} 条 (静态: 零调用方 + 只有 e2e); 线上记录自 ${seen?.since ?? "无"} 起 ${rows[0]?.days ?? 0} 天, 门槛 ${need} 天`);
console.log(`可删 ${count("可删")}, 再等 ${count("再等")}, 有调用 ${count("有调用")}`);
for (const r of rows) console.log(`  ${r.verdict}${r.verdict === "再等" ? ` ${r.wait} 天` : ""}  ${r.kind}  ${r.route}${r.n ? `  调用 ${r.n} 次, 最后 ${r.last}` : ""}  ${r.at}`);
