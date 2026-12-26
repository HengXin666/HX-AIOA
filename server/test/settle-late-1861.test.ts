import assert from "node:assert/strict";
import { test } from "node:test";
import { evCursor, type Envelope, type EventInput, type RouteInfo } from "@hx-aioa/protocol";
import { Pipeline } from "../src/pipeline";
import { EventStore } from "../src/store";
import { TopicStore } from "../src/topic/store";
import { memSql } from "./sql";
import { meterWrites } from "./write-meter";

// #1861: 定稿到回执一段里原地落定推迟到段末; 段里回执并进卡 (put 整条覆盖) 时定稿那次 UPDATE 不进库, 没被盖掉的段末照写同一个 rev; 段内读与帧同改前
const ROUTE: RouteInfo = { action: "push", channels: ["ws"], reason: "外接回帖" };
const SOURCE = { id: "ctx:g1", name: "A", type: "agent" };
const ROOM = "r1";
const UPD_EV = /^\s*UPDATE ev\b/i;

function setup() {
  const sql = memSql();
  const store = new EventStore(sql, (fn) => fn());
  const w = meterWrites(sql);
  const upd: string[] = [];
  const raw = sql.exec.bind(sql);
  Object.assign(sql, { exec: (q: string, ...b: unknown[]) => (UPD_EV.test(q) && upd.push(q), raw(q, ...b)) });
  const frames: Envelope[] = [];
  const sockets = { deliverEv: (e: Envelope) => void frames.push(e), ownerHides: () => false };
  const p = new Pipeline({} as never, {} as never, store, { rules: async () => [] } as never, {} as never, sockets as never, { set: async () => undefined } as never);
  const card = (state: "going" | "done", text: string, opt: { settle?: boolean; rcpt?: boolean } = {}) => {
    const input: EventInput = { kind: "event", channel: ROOM, dedupeKey: "bridge:1", data: { title: text, severity: "normal", card: { state, parts: [{ type: "text", text }] }, ...(opt.rcpt ? { rcpt: { seq: 1, to: "ctx:pm", state: "done" } } : {}) } as never };
    return p.fromInput(input, { source: SOURCE }, ROUTE, { settle: !!opt.settle });
  };
  const say = (text: string) => p.fromInput({ kind: "event", channel: ROOM, data: { title: text, severity: "normal" } } as EventInput, { source: { id: "user:u", name: "u", type: "user" } }, ROUTE);
  const dbState = (id: string) => (JSON.parse(sql.exec<{ body: string }>("SELECT body FROM ev WHERE id = ?", id).one().body) as { data: { card: { state: string } } }).data.card.state;
  const dbRev = (id: string) => sql.exec<{ rev: number | null }>("SELECT rev FROM ev WHERE id = ?", id).one().rev;
  return { sql, store, w, upd, frames, card, say, dbState, dbRev };
}

const stateOf = (ev: Envelope | null | undefined) => (ev?.data as { card?: { state?: string } } | undefined)?.card?.state;

test("段里定稿后回执整条覆盖: 定稿不写 UPDATE, 只剩回执的删旧插新; 段内读与实时帧看到落定版, 末态同改前", async () => {
  const t = setup();
  const pin = await t.card("going", "第一段");
  await t.say("别人插一句");
  t.upd.length = 0;
  t.frames.length = 0;
  let inside: Envelope | null = null;
  let settled: Envelope | null = null;
  await t.store.settleBatch(async () => {
    settled = await t.card("done", "定稿", { settle: true });
    inside = t.store.get(pin.id);
    assert.equal(t.dbState(pin.id), "going", "段内库里还是开张那一版 (推迟写)");
    await t.card("done", "定稿 + 回执", { rcpt: true });
  });
  assert.equal(settled!.seq, pin.seq, "定稿那一步照旧回原位 seq");
  assert.ok((settled!.rev ?? 0) > pin.seq, "定稿那一步照旧带 rev");
  assert.equal(stateOf(inside), "done", "段内读 (回执取卡) 看到落定版");
  assert.equal(stateOf(t.frames[0]), "done", "定稿的实时帧照发");
  assert.deepEqual(t.upd, [], "定稿那次 UPDATE ev 不进库");
  const now = t.store.get(pin.id)!;
  assert.equal(stateOf(now), "done");
  assert.ok(now.seq > settled!.rev!, "回执换的新 seq 在定稿 rev 之后 (游标不倒退)");
  assert.equal(t.dbState(pin.id), "done");
  assert.equal(t.store.inChannel(ROOM, 0, 10).filter((e) => e.id === pin.id).length, 1, "不多出一行");
});

test("段里没有回执 (人起的回合): 段末照写一次 UPDATE, rev 同定稿那一步发出的", async () => {
  const t = setup();
  const pin = await t.card("going", "第一段");
  t.upd.length = 0;
  let settled: Envelope | null = null;
  await t.store.settleBatch(async () => {
    settled = await t.card("done", "定稿", { settle: true });
  });
  assert.equal(t.upd.length, 1, "段末一次 UPDATE");
  assert.equal(t.dbState(pin.id), "done");
  assert.equal(t.dbRev(pin.id), settled!.rev, "库里 rev 就是帧里发出的");
  assert.equal(evCursor(t.store.get(pin.id)!), settled!.rev);
});

test("段里重复定稿当没命中 (同改前库里已不是 going); 出错也在段末写", async () => {
  const t = setup();
  const pin = await t.card("going", "第一段");
  t.upd.length = 0;
  await assert.rejects(
    t.store.settleBatch(async () => {
      await t.card("done", "定稿", { settle: true });
      const again = await t.store.settleInPlace({ ...(t.store.get(pin.id) as Envelope), ts: Date.now() });
      assert.equal(again, null, "已落定的不再落定");
      throw new Error("段里出错");
    }),
    /段里出错/,
  );
  assert.equal(t.upd.length, 1);
  assert.equal(t.dbState(pin.id), "done", "出错也写");
});

test("段里别的原地改写 (表情 rewrite) 前先写推迟的落定, 不被它盖掉", async () => {
  const t = setup();
  const pin = await t.card("going", "第一段");
  await t.store.settleBatch(async () => {
    const done = (await t.card("done", "定稿", { settle: true }))!;
    t.store.rewrite({ ...done, data: { ...(done.data as object), reactions: { "👍": ["u"] } } } as Envelope);
  });
  assert.equal(t.dbState(pin.id), "done");
  assert.ok(t.dbRev(pin.id), "rev 已写");
});

test("段外照旧当场写 (行为同 #1463)", async () => {
  const t = setup();
  const pin = await t.card("going", "第一段");
  t.upd.length = 0;
  await t.card("done", "定稿", { settle: true });
  assert.equal(t.upd.length, 1);
  assert.equal(t.dbState(pin.id), "done");
});

test("议题按 id 读 (#1861): 同一实例只读一次库, put / commit / 删群后读到新的", () => {
  const sql = memSql();
  new EventStore(sql, (fn) => fn());
  const topics = new TopicStore(sql);
  const reads: string[] = [];
  const raw = sql.exec.bind(sql);
  Object.assign(sql, { exec: (q: string, ...b: unknown[]) => (q.startsWith("SELECT body FROM topic WHERE id") && reads.push(q), raw(q, ...b)) });
  const base = { id: 5, room: ROOM, title: "议题", status: "open", by: "u", created: 1, last: 1, count: 0 } as never;
  assert.equal(topics.get(5), null);
  assert.equal(topics.get(5), null);
  assert.equal(reads.length, 1, "没有的也记住");
  topics.put(base);
  assert.equal(topics.get(5)?.title, "议题", "put 后读到");
  const a = topics.get(5)!;
  a.title = "调用方改了拷贝";
  assert.equal(topics.get(5)?.title, "议题", "给拷贝, 调用方改不到缓存");
  topics.commit({ ...(base as object), title: "改名", status: "closed" } as never, "open", []);
  assert.equal(topics.get(5)?.title, "改名", "commit 后读到新的");
  topics.dropRoom(ROOM);
  assert.equal(topics.get(5), null, "删群后没了");
  assert.equal(reads.length, 3, "commit 与删群后各读一次库");
});
