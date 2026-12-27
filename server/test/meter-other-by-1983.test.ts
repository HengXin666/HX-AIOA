import assert from "node:assert/strict";
import { test } from "node:test";
import type { CfSqlRow } from "@hx-aioa/protocol";
import { MAX_REST, OTHER_BY_MAX, foldRest, intoHour, mergeRest } from "../src/sql-meter-hours";

// #1983: 小时桶「其他」(rest 满了淘汰的轻入口) 原来只剩合计与一条最重语句, 拆不出是哪些入口; 改成按入口记 [次数, 读, 写]

const NOW = Date.parse("Sun 2026-12-27 3:10 AM UTC (UTC+00:00)");
const AT = Date.parse("Sun 2026-12-27 3:00 AM UTC (UTC+00:00)");
const row = (entry: string, stmt: string, r: number, w = 0, n = 1): CfSqlRow => ({ entry, stmt, n, r, w, ret: r });

test("其他按入口拆: 每个掉进其他的入口读写可查, 合计等于其他, Hub 读按入口覆盖 100%", () => {
  const rows: CfSqlRow[] = [];
  for (let i = 0; i < 80; i++) rows.push(row(`GET /hot${i}`, `s${i}`, 1000)); // 占满语句行
  for (let i = 0; i < MAX_REST; i++) rows.push(row(`GET /mid${i}`, "m", 100 + i)); // 占满具名 rest
  for (let i = 0; i < 40; i++) rows.push(row(`GET /light${i}`, "l1", 3 + i), row(`GET /light${i}`, "l2", 1, 0, 2)); // 轻入口: 进其他
  rows.push(row("GET /late", "x", 500)); // 后到更重: 顶掉最轻的具名入口, 被顶掉的整份进其他
  const h = intoHour({}, rows, new Map(), 1, NOW)[AT]!;
  const o = h.rest!["其他"]!;
  const by = o.by!;
  const sum = (i: 0 | 1 | 2) => Object.values(by).reduce((n, v) => n + v[i], 0);
  assert.equal(sum(1), o.r, "按入口的读合计等于其他");
  assert.equal(sum(0), o.n);
  assert.deepEqual(by["GET /light5"], [3, 9, 0]);
  assert.ok(by["GET /mid0"], "被顶掉的具名入口按名进其他");
  // 每个入口的读都能落到语句行, 具名 rest 或其他里的某个入口
  const named = new Map<string, number>();
  for (const r of h.rows) named.set(r.entry, (named.get(r.entry) ?? 0) + r.r);
  for (const [e, x] of Object.entries(h.rest!)) if (e !== "其他") named.set(e, (named.get(e) ?? 0) + x.r);
  for (const [e, v] of Object.entries(by)) named.set(e, (named.get(e) ?? 0) + v[1]);
  assert.equal([...named.values()].reduce((a, b) => a + b, 0), h.rowsRead);
  for (const r of rows) assert.ok(named.has(r.entry), `${r.entry} 有名字`);
});

test("其他里按入口封顶: 满了淘汰最轻, 合计照旧不丢", () => {
  const rest = {};
  for (let i = 0; i < MAX_REST; i++) foldRest(rest, row(`GET /named${i}`, "n", 10_000));
  for (let i = 0; i < OTHER_BY_MAX + 10; i++) foldRest(rest, row(`GET /o${i}`, "o", i + 1));
  const o = (rest as Record<string, { r: number; by?: Record<string, number[]> }>)["其他"]!;
  assert.equal(Object.keys(o.by!).length, OTHER_BY_MAX);
  assert.ok(!o.by!["GET /o0"] && o.by![`GET /o${OTHER_BY_MAX + 9}`], "最轻的被淘汰, 重的留下");
  assert.equal(o.r, ((OTHER_BY_MAX + 10) * (OTHER_BY_MAX + 11)) / 2, "其他合计不丢");
});

test("跨实例合并报表: 其他的按入口一起并, 入口名带实例前缀", () => {
  const a = {};
  const b = {};
  for (let i = 0; i < MAX_REST; i++) (foldRest(a, row(`N${i}`, "n", 1000)), foldRest(b, row(`N${i}`, "n", 1000)));
  foldRest(a, row("GET /x", "x", 5));
  foldRest(b, row("GET /x", "x", 7));
  foldRest(b, row("GET /y", "y", 2));
  const m = mergeRest(mergeRest({}, a), b);
  assert.deepEqual(m["其他"]!.by, { "GET /x": [2, 12, 0], "GET /y": [1, 2, 0] });
  const t = mergeRest({}, b, (k) => `[vps] ${k}`);
  assert.deepEqual(t["[vps] 其他"]!.by, { "[vps] GET /x": [1, 7, 0], "[vps] GET /y": [1, 2, 0] });
});
