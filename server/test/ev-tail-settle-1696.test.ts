import assert from "node:assert/strict";
import { test } from "node:test";
import type { Envelope } from "@hx-aioa/protocol";
import { OVERVIEW_SCAN } from "../src/constants";
import { EventStore, type TailEdge, type TailSnap } from "../src/store";
import { snapPatch } from "../src/store-pending";
import { memSql } from "./sql";

// #1696: 云 Agent 回合卡落定 (开张只在内存, #1631) 不再删 ev 尾巴快照, 冷唤醒的总览接着快照只补增量, 结果与整段读一致
const G = "1001";
const SRC = { id: "hark", name: "Hark", type: "agent" };
const msg = (i: number): Envelope => ({ id: `m${i}`, seq: 0, ts: 1_000 + i, kind: "event", channel: G, source: SRC, priority: "worth_reading", data: { title: `消息 ${i}`, severity: "info" } }) as Envelope;
const card = (state: string): Envelope => ({ id: "card", seq: 0, ts: 9_000, kind: "event", channel: G, source: SRC, dedupeKey: "turn1", priority: "happening", data: { title: "回合", severity: "info", card: { state, ...(state === "going" ? {} : { parts: [{ text: "好了" }] }) } } }) as Envelope;

function fakeEdge(): TailEdge & { has(): boolean } {
  let body: string | null = null;
  return { get: async () => (body ? (JSON.parse(body) as TailSnap) : null), put: async (s) => void (body = JSON.stringify(s)), drop: async () => void (body = null), has: () => body !== null };
}

function evRows(sql: SqlStorage) {
  const exec = sql.exec.bind(sql);
  let rows = 0;
  sql.exec = ((q: string, ...b: unknown[]) => {
    const r = exec(q, ...b);
    if (/^\s*select\b/i.test(q) && /\bFROM ev\b/.test(q)) rows += r.toArray().length;
    return r;
  }) as typeof sql.exec;
  return { take: () => ((r) => ((rows = 0), r))(rows) };
}

const ids = (evs: Envelope[]) => evs.map((e) => `${e.id}@${e.seq}`);
const truth = (sql: SqlStorage) => ids(new EventStore(sql, (fn) => fn(), null).recent(OVERVIEW_SCAN));

async function seeded() {
  const sql = memSql();
  const edge = fakeEdge();
  const a = new EventStore(sql, (fn) => fn(), edge);
  for (let i = 0; i < 1_100; i++) a.put(msg(i));
  await a.latest(OVERVIEW_SCAN);
  await a.edgeIdle();
  return { sql, edge, a };
}

test("尾巴在内存时落定: 快照写回不删, 冷唤醒只读 MAX(seq)", async () => {
  const { sql, edge, a } = await seeded();
  a.pendOpen(card("going"));
  for (let i = 0; i < 3; i++) a.put(msg(2_000 + i));
  a.settleInPlace(card("done"));
  await a.edgeIdle();
  assert.ok(edge.has(), "快照还在");
  const m = evRows(sql);
  const cold = new EventStore(sql, (fn) => fn(), edge);
  const got = ids(await cold.latest(OVERVIEW_SCAN));
  assert.equal(m.take(), 1);
  assert.deepEqual(got, truth(sql));
});

test("冷实例落定 (尾巴没装): 快照不删, 冷唤醒补读快照之后的新行, 落定的卡在里面", async () => {
  const { sql, edge } = await seeded();
  const b = new EventStore(sql, (fn) => fn(), edge);
  b.pendOpen(card("going"));
  b.put(msg(3_000));
  b.settleInPlace(card("done"));
  await b.edgeIdle();
  assert.ok(edge.has());
  const m = evRows(sql);
  const cold = new EventStore(sql, (fn) => fn(), edge);
  const got = ids(await cold.latest(OVERVIEW_SCAN));
  assert.ok(m.take() <= 3, "MAX(seq) 1 + 新行 2");
  assert.deepEqual(got, truth(sql));
  assert.ok(got.some((x) => x.startsWith("card@")));
});

test("snapPatch: 同 id 换新版; 快照头之后与满窗口更早的不改; 窗口内按 seq 插进去并截到容量", () => {
  const e = (id: string, seq: number) => ({ id, seq }) as Envelope;
  const rows = [e("a", 10), e("b", 12), e("c", 14)];
  assert.deepEqual(snapPatch(rows, 14, 3, { ...e("b", 12), ts: 1 } as Envelope)?.map((x) => x.ts), [undefined, 1, undefined]);
  assert.equal(snapPatch(rows, 14, 3, e("d", 15)), null, "快照头之后的冷唤醒会补读");
  assert.equal(snapPatch(rows, 14, 3, e("d", 9)), null, "满窗口更早的不在最近 cap 条里");
  assert.deepEqual(snapPatch(rows, 14, 3, e("d", 13))?.map((x) => x.id), ["b", "d", "c"]);
  assert.deepEqual(snapPatch(rows, 14, 5, e("d", 9))?.map((x) => x.id), ["d", "a", "b", "c"], "窗口没满时更早的也补");
});
