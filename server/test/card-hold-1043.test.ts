import assert from "node:assert/strict";
import { test } from "node:test";
import type { Envelope, EventInput, RouteInfo } from "@hx-aioa/protocol";
import { Pipeline } from "../src/pipeline";
import { EventStore } from "../src/store";
import { memSql } from "./sql";

const T0 = 1_800_000_000_000;
const ROUTE: RouteInfo = { action: "silent", channels: ["ws"], reason: "外接回帖" };
const SOURCE = { id: "ctx:g1", name: "A", type: "agent" };

// 写 ev 表的语句条数 (DO 按行计费: 每次 put 是 DELETE + INSERT, 连同索引与序号表约 12 行)
function counted() {
  const base = memSql();
  const n = { writes: 0 };
  const sql = {
    exec: (q: string, ...b: unknown[]) => {
      if (/^\s*(insert|delete|update)\b[^;]*\bev\b/i.test(q)) n.writes += 1;
      return base.exec(q, ...b);
    },
  } as unknown as SqlStorage;
  return { sql, n };
}

function setup() {
  const { sql, n } = counted();
  const store = new EventStore(sql, (fn) => fn());
  n.writes = 0;
  const frames: Envelope[] = [];
  const sockets = { deliverEv: (e: Envelope) => void frames.push(e), ownerHides: () => false };
  const p = new Pipeline({} as never, {} as never, store, { rules: async () => [] } as never, {} as never, sockets as never, {} as never);
  const later: (() => void)[] = [];
  p.later = (fn) => void later.push(fn);
  let now = T0;
  const clock = (t: number) => (now = t);
  const card = async (state: "going" | "done", text: string, at = now) => {
    clock(at);
    const real = Date.now;
    Date.now = () => now;
    try {
      const input: EventInput = { kind: "event", channel: "r1", dedupeKey: "turn:1", data: { title: text, severity: "normal", card: { state, parts: [{ type: "text", text }] } } as never };
      return await p.fromInput(input, { source: SOURCE }, ROUTE);
    } finally {
      Date.now = real;
    }
  };
  return { store, frames, n, card, later };
}

const rowOf = (store: EventStore) => store.since(0, 10)[0];
const textOf = (ev: Envelope | undefined) => (ev?.data as { title?: string } | undefined)?.title;

test("60 秒内的进度只发实时帧: 一次落库, 每步一帧 (同 seq), 落定时写最终版", async () => {
  const t = setup();
  const first = await t.card("going", "step 0");
  const afterOpen = t.n.writes;
  for (let i = 1; i <= 10; i++) await t.card("going", `step ${i}`, T0 + i * 5000);
  assert.equal(t.n.writes, afterOpen, "进度不写库");
  assert.equal(t.frames.length, 11, "每步一帧");
  assert.ok(t.frames.every((f) => f.seq === first.seq && f.id === first.id), "帧带库里那版的 seq, 客户端按 id 原地替换");
  assert.equal(textOf(t.frames.at(-1)), "step 10");
  assert.equal(textOf(rowOf(t.store)), "step 0", "补拉看到的是上次落库的");
  assert.equal(textOf(t.store.byDedupe("ctx:g1|turn:1") ?? undefined), "step 10", "按去重键读到内存里的最新版, 回合卡在它上面接着改");
  const done = await t.card("done", "final", T0 + 55_000);
  assert.equal(t.n.writes, afterOpen + 2, "落定写一次 (DELETE + INSERT)");
  assert.ok(done.seq > first.seq);
  assert.equal(textOf(rowOf(t.store)), "final");
  assert.equal(t.frames.at(-1)?.seq, done.seq);
});

test("进行中满 60 秒落一次库; 停住不动时到点补落最新版", async () => {
  const t = setup();
  await t.card("going", "a");
  const w = t.n.writes;
  await t.card("going", "b", T0 + 30_000);
  assert.equal(t.n.writes, w);
  const c = await t.card("going", "c", T0 + 61_000);
  assert.equal(t.n.writes, w + 2, "满 60 秒照常落库, 换新 seq");
  assert.equal(textOf(rowOf(t.store)), "c");
  await t.card("going", "d", T0 + 70_000);
  assert.equal(t.n.writes, w + 2);
  for (const fn of t.later.splice(0)) fn();
  await new Promise((r) => setImmediate(r));
  assert.equal(textOf(rowOf(t.store)), "d", "到点补落内存里的最新版");
  assert.ok(rowOf(t.store).seq > c.seq);
});

test("一个回合的 ev 写入: 30 步进度 + 落定从 31 次落库降到 3 次 (62 条写语句到 6 条)", async () => {
  const t = setup();
  await t.card("going", "s0");
  for (let i = 1; i < 30; i++) await t.card("going", `s${i}`, T0 + i * 3000);
  await t.card("done", "end", T0 + 95_000);
  // 改动前每步 DELETE + INSERT = 62 条; 现在开张, 满 60 秒那次, 落定各一次
  assert.equal(t.n.writes, 6);
  assert.equal(t.frames.length, 31, "在线客户端每步都收到");
});
