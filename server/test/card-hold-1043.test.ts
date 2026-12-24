import assert from "node:assert/strict";
import { test } from "node:test";
import type { Envelope, EventInput, RouteInfo } from "@hx-aioa/protocol";
import { Pipeline } from "../src/pipeline";
import { EventStore } from "../src/store";
import { memSql } from "./sql";
import { meterWrites } from "./write-meter";

const T0 = 1_800_000_000_000;
const ROUTE: RouteInfo = { action: "silent", channels: ["ws"], reason: "外接回帖" };
const SOURCE = { id: "ctx:g1", name: "A", type: "agent" };

// #1043 #1350: 进行中的卡中间版只发实时帧, 不写库也不排闹钟; 只有开张与落定落库 (durable 的一步原地 UPDATE 1 行)
function setup(sql = memSql()) {
  const store = new EventStore(sql, (fn) => fn());
  const w = meterWrites(sql);
  const frames: Envelope[] = [];
  const timers: string[] = [];
  const sockets = { deliverEv: (e: Envelope) => void frames.push(e), ownerHides: () => false };
  const p = new Pipeline({} as never, {} as never, store, { rules: async () => [] } as never, {} as never, sockets as never, { set: async (k: string) => void timers.push(k) } as never);
  let now = T0;
  const card = async (state: "going" | "done", text: string, at = now, durable = false) => {
    now = at;
    const real = Date.now;
    Date.now = () => now;
    try {
      const input: EventInput = { kind: "event", channel: "r1", dedupeKey: "turn:1", data: { title: text, severity: "normal", card: { state, parts: [{ type: "text", text }] } } as never };
      return await p.fromInput(input, { source: SOURCE }, ROUTE, { durable });
    } finally {
      Date.now = real;
    }
  };
  return { sql, store, frames, w, card, timers };
}

const rowOf = (store: EventStore) => store.since(0, 10)[0];
const rawRow = (sql: SqlStorage) => JSON.parse(sql.exec<{ body: string }>("SELECT body FROM ev").toArray()[0]!.body) as Envelope;
const textOf = (ev: Envelope | undefined) => (ev?.data as { title?: string } | undefined)?.title;

test("进度只发实时帧: 开张一次落库, 之后多久都不写库不排闹钟, 每步一帧 (同 seq), 落定写最终版换新 seq", async () => {
  const t = setup();
  const first = await t.card("going", "step 0");
  const afterOpen = t.w.total();
  assert.ok(afterOpen > 0, "开张落库");
  for (let i = 1; i <= 30; i++) await t.card("going", `step ${i}`, T0 + i * 20_000);
  assert.equal(t.w.total(), afterOpen, "10 分钟的进度一行不写");
  assert.deepEqual(t.timers, [], "不排补落闹钟");
  assert.equal(t.frames.length, 31, "每步一帧");
  assert.ok(t.frames.every((f) => f.seq === first.seq && f.id === first.id), "帧带库里那版的 seq, 客户端按 id 原地替换");
  assert.equal(textOf(rawRow(t.sql)), "step 0", "库里还是开张那版");
  assert.equal(textOf(rowOf(t.store)), "step 30", "补拉 (since) 盖上内存里的最新版, 同 seq");
  assert.equal(textOf(t.store.groupBefore("r1", Number.MAX_SAFE_INTEGER, 10)[0]), "step 30", "群页同样");
  assert.equal(textOf(t.store.inChannel("r1", 0, 10)[0]), "step 30");
  assert.equal(textOf(t.store.recent(10).at(-1)), "step 30", "tail 同样");
  assert.equal(textOf(t.store.byDedupe("ctx:g1|turn:1") ?? undefined), "step 30", "按去重键读到内存里的最新版");
  const done = await t.card("done", "final", T0 + 700_000);
  assert.ok(done.seq > first.seq, "落定换新 seq");
  assert.equal(textOf(rawRow(t.sql)), "final");
  assert.equal(t.frames.at(-1)?.seq, done.seq);
});

test("durable 的一步原地 UPDATE 1 行 (seq 不变), 其余进度照旧不写", async () => {
  const t = setup();
  const a = await t.card("going", "a");
  t.w.reset();
  await t.card("going", "b", T0 + 1000);
  assert.equal(t.w.total(), 0);
  const c = await t.card("going", "c", T0 + 2000, true);
  assert.deepEqual(t.w.by, { ev: 1 }, "只改 ev 一行");
  assert.equal(c.seq, a.seq, "不换 seq");
  assert.equal(textOf(rawRow(t.sql)), "c");
  assert.equal(t.store.durable, 1, "单独计数");
  await t.card("going", "d", T0 + 3000);
  assert.equal(t.w.total(), 1);
});

test("休眠 (新实例) 丢了内存里的中间版: 库里是开张那版, 新实例认得出这张卡丢过 (lost)", async () => {
  const t = setup();
  const a = await t.card("going", "a");
  await t.card("going", "b", T0 + 1000);
  assert.equal(t.store.lost(a.id), false, "本实例开的");
  const fresh = new EventStore(t.sql, (fn) => fn());
  assert.equal(textOf(fresh.get(a.id) ?? undefined), "a");
  assert.equal(fresh.lost(a.id), true);
});
