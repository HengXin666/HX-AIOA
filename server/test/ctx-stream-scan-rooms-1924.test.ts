import assert from "node:assert/strict";
import { test } from "node:test";
import type { Envelope } from "@hx-aioa/protocol";
import { CtxService } from "../src/ctx/service";
import { handleCtx } from "../src/ctx/route";
import { EventStore, groupOf } from "../src/store";
import { BASE, OWNER_UID, chatCore } from "./chat-core";
import { memSql } from "./sql";

// #1924: 全局流 scan 原来按全部群 seq 扫增量, 冷实例再按 ev_rev 扫全部群的原地落定, 单群令牌把别的群的消息读出来再丢;
// 改后单群令牌只按本群 (grp, seq) 与 ev_grp_rev 扫。读行近似 CF rowsRead: 返回行 + 落定索引区间里要回表看的行
const MINE = "1001";
const OTHERS = 20;
const PER_ROOM = 30;
const CARDS = 3;
const ROUTE = { action: "push", channels: ["ws"], reason: "测试" } as const;
const SRC = { id: "ctx:g1", name: "A", type: "agent" };
const other = (i: number) => String(2001 + i);
const card = (id: string, grp: string, state: "going" | "done") =>
  ({ id, seq: 0, ts: 1000, kind: "event", source: SRC, channel: grp, dedupeKey: `bridge:${id}`, priority: "happening", data: { title: id, card: { state, parts: [{ type: "text", text: state }] } } }) as unknown as Envelope;

function counting(sql: SqlStorage) {
  const n = { ev: 0 };
  const exec = sql.exec.bind(sql);
  const wrapped = Object.create(sql) as SqlStorage;
  (wrapped as { exec: SqlStorage["exec"] }).exec = ((q: string, ...b: unknown[]) => {
    const rows = exec(q, ...b).toArray();
    if (/^\s*(WITH|SELECT)\b[^]*\bFROM ev\b/i.test(q)) {
      if (/INDEXED BY ev_rev WHERE rev IS NOT NULL AND rev >/.test(q)) n.ev += exec<{ n: number }>("SELECT COUNT(*) AS n FROM ev INDEXED BY ev_rev WHERE rev IS NOT NULL AND rev > ?", b[0]).one().n;
      else if (/INDEXED BY ev_grp_rev WHERE rev IS NOT NULL AND grp = \? AND rev >/.test(q)) n.ev += exec<{ n: number }>("SELECT COUNT(*) AS n FROM ev INDEXED BY ev_grp_rev WHERE rev IS NOT NULL AND grp = ? AND rev > ?", b[0], b[1]).one().n;
      else n.ev += rows.length;
    }
    return Object.assign(rows[Symbol.iterator](), { toArray: () => rows, one: () => rows[0], rowsRead: rows.length, rowsWritten: 0 }) as never;
  }) as SqlStorage["exec"];
  return { sql: wrapped, n };
}

function instance(sql: SqlStorage) {
  const t = chatCore(["u_b"], sql);
  const host = { acceptWebSocket() {}, getWebSockets: () => [] };
  const ctx = new CtxService(sql, host as never, () => t.core);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, presence: { sent() {}, polled() {}, typed() {} } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  const say = (ch: string, text: string) =>
    t.core.pipeline.fromInput({ kind: "event", channel: ch, data: { title: text, severity: "normal" } } as never, { source: { id: "user:u_b", name: "u_b", type: "user" }, by: "u_b" }, ROUTE) as Promise<Envelope>;
  return { ...t, ctx, say };
}

test("单群令牌开流补发: 只按本群扫, ev 读行降到本群量级, 送达与按全部群扫后筛的逐条相同", async () => {
  const base = memSql();
  const warm = instance(base);
  warm.chats.patchChat(MINE, { title: "本群" });
  for (let i = 0; i < OTHERS; i++) warm.chats.patchChat(other(i), { title: `群 ${i}` });
  const g = await warm.ctx.store.issue(OWNER_UID, { kind: "local", name: "单群", scope: { kind: "room", channel: MINE }, perms: ["read"], ttlMs: 86_400_000 });
  // 先用一次令牌 (头一次用会在本群发 "已接入"), 补发窗口里只有下面造的行
  const hello = new URL(`${BASE}/api/v1/ctx/stream?wait=0`);
  assert.equal((await handleCtx(warm.core, new Request(hello, { headers: { Authorization: `Bearer ${g.token}` } }), hello)).status, 200);
  const raw = new EventStore(base, (fn) => fn());
  for (let i = 0; i < OTHERS; i++) for (let c = 0; c < CARDS; c++) raw.put(card(`c${i}-${c}`, other(i), "going"));
  raw.put(card("mine-card", MINE, "going"));
  const start = raw.head();
  const mine: number[] = [];
  for (let k = 0; k < PER_ROOM; k++) {
    for (let i = 0; i < OTHERS; i++) await warm.say(other(i), `别的群 ${i}-${k}`);
    if (k % 10 === 0) mine.push((await warm.say(MINE, `本群 ${k}`)).seq);
  }
  // 游标之后各群的卡原地落定 (seq 早于游标, rev 在游标之后)
  const settle = new EventStore(base, (fn) => fn());
  for (let i = 0; i < OTHERS; i++) for (let c = 0; c < CARDS; c++) assert.ok(settle.settleInPlace(card(`c${i}-${c}`, other(i), "done")));
  assert.ok(settle.settleInPlace(card("mine-card", MINE, "done")));

  // 改前口径: 冷实例按全部群 seq + rev 扫到 head, 再按群筛
  const before = counting(base);
  const old = instance(before.sql);
  const head = await old.core.store.head();
  const want: number[] = [];
  for (let cur = start; ; ) {
    const evs = await old.core.store.since(cur, 200);
    for (const e of evs) if (groupOf(e) === MINE && !e.deleted) want.push(e.seq);
    const last = evs.at(-1);
    if (evs.length < 200 || !last) break;
    cur = Math.max(last.seq, (last as { rev?: number }).rev ?? 0);
    if (cur >= head) break;
  }

  // 改后: 冷实例走 /ctx/stream 长轮询 (同一条 scan, WS 补发与 Worker 代等也走它)
  const after = counting(base);
  const cold = instance(after.sql);
  const got: number[] = [];
  let pages = 0;
  for (let cur = start; ; pages++) {
    const url = new URL(`${BASE}/api/v1/ctx/stream?cursor=${cur}&wait=0`);
    const res = await handleCtx(cold.core, new Request(url, { headers: { Authorization: `Bearer ${g.token}` } }), url);
    assert.equal(res.status, 200);
    const b = JSON.parse(await res.text()) as { events: { seq: number }[]; cursor: number; more?: boolean };
    got.push(...b.events.map((e) => e.seq));
    cur = b.cursor;
    if (!b.more) break;
  }
  console.log(`单群令牌冷实例补发 (别的群 ${OTHERS} 个各 ${PER_ROOM} 条 + ${CARDS} 张落定卡, 本群 ${mine.length} 条 + 1 张): ev 读行 改前 ${before.n.ev} 改后 ${after.n.ev}, 改后 ${pages + 1} 页`);
  assert.deepEqual(got, want);
  assert.equal(got.length, mine.length + 1);
  assert.ok(after.n.ev * 10 <= before.n.ev, `改前 ${before.n.ev} 改后 ${after.n.ev}`);
});
