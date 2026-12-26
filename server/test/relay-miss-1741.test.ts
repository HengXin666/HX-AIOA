import assert from "node:assert/strict";
import { test } from "node:test";
import type { Envelope } from "@hx-aioa/protocol";
import type { LastEdge, LastSnap } from "../src/ctx/bridge-last";
import { CtxStore, type Bridge } from "../src/ctx/store";
import { EventStore } from "../src/store";
import { EvStore } from "../src/store-ev";
import { memSql } from "./sql";

// #1741: 读副本作废后回落主 Hub, 读过的留内存 (每群群流 / 每议题最新一页, 触发时刻, 桥接最近一回合), 写的地方按精确 key 作废; 结果与读库逐条相同
const SRC = { id: "user:u", name: "u", type: "user" };
const mk = (id: string, ch: string, title: string, topic?: number, ts = 1000) => ({ id, seq: 0, ts, kind: "event", source: SRC, channel: ch, priority: "happening", data: { title }, ...(topic ? { topic } : {}) }) as unknown as Envelope;
const plainJson = (l: Envelope[]) => l.map((e) => JSON.parse(JSON.stringify(e)) as Envelope);
const MAX = Number.MAX_SAFE_INTEGER;

function counted() {
  const sql = memSql();
  const n = { page: 0, seq: 0 };
  const exec = sql.exec.bind(sql);
  (sql as { exec: SqlStorage["exec"] }).exec = ((q: string, ...b: unknown[]) => {
    const cur = exec(q, ...(b as SqlStorageValue[]));
    if (/WHERE grp = \? AND seq < \?|WHERE topic = \? AND seq < \?/.test(q)) n.page += cur.toArray().length;
    if (/FROM ev WHERE seq = \?/.test(q)) n.seq += cur.toArray().length;
    return cur;
  }) as SqlStorage["exec"];
  return { sql, store: new EventStore(sql, (fn) => fn()), n, plain: () => new EventStore(sql, (fn) => fn()) };
}

test("#1741 群流与议题最新页: 随机入库, 覆盖换 seq, 进出议题, 原地改, 撤回, 清群后与读库逐条一致; 新消息之后的最新页不读库", () => {
  const { store, n, plain } = counted();
  let rnd = 11;
  const r = (k: number) => ((rnd = (rnd * 1103515245 + 12345) % 2147483648), rnd % k);
  const chs = ["1001", "1002", "1003"];
  const topicOf = () => (r(4) === 0 ? 9 : undefined);
  for (let i = 0; i < 60; i++) store.put(mk(`m${i}`, chs[r(3)]!, `消息 ${i}`, topicOf()));
  let served = 0;
  let asked = 0;
  for (let round = 0; round < 400; round++) {
    const op = r(12);
    const id = `m${r(90)}`;
    if (op < 5) store.put(mk(op < 3 ? `new${round}` : id, chs[r(3)]!, `第 ${round} 版`, topicOf()));
    else if (op === 5) {
      const cur = store.get(id);
      if (cur) store.rewrite({ ...cur, data: { title: `原地 ${round}` } } as Envelope);
    } else if (op === 6) {
      const cur = store.get(id);
      if (cur) store.put({ ...cur, deleted: { at: 2000 + round, by: "u" } } as Envelope);
    } else if (op === 7 && r(10) === 0) store.clearGroup(chs[r(3)]!, store.head() - r(20));
    const ch = chs[r(3)]!;
    const before = r(3) === 0 ? store.head() + 1 - r(30) : MAX;
    const limit = 1 + r(25);
    n.page = 0;
    const inTopic = r(3) === 0;
    const got = inTopic ? store.topicBefore(9, before, limit) : store.groupBefore(ch, before, limit, true);
    const read = n.page;
    const want = inTopic ? plain().topicBefore(9, before, limit) : plain().groupBefore(ch, before, limit, true);
    assert.deepEqual(plainJson(got), plainJson(want), `第 ${round} 轮 ${ch} before ${before} limit ${limit}`);
    asked++;
    if (read === 0) served++;
  }
  assert.ok(served > asked / 3, `记住的页答了 ${served} / ${asked} 次`);
});

test("#1741 群流最新页: 先读一次, 之后每来一条新消息再读最新页都不读库, 与读库相同; 返回副本改了不污染", () => {
  const { store, n, plain } = counted();
  for (let i = 0; i < 120; i++) store.put(mk(`a${i}`, "1001", `群 ${i}`));
  for (let i = 0; i < 400; i++) store.put(mk(`b${i}`, "1002", `别的 ${i}`));
  store.groupBefore("1001", MAX, 50, true);
  for (let i = 0; i < 10; i++) {
    store.put(mk(`c${i}`, "1001", `新 ${i}`));
    n.page = 0;
    const got = store.groupBefore("1001", MAX, 50, true);
    assert.equal(n.page, 0);
    assert.deepEqual(plainJson(got), plainJson(plain().groupBefore("1001", MAX, 50, true)));
  }
  const page = store.groupBefore("1001", MAX, 1, true);
  (page[0]!.data as { title: string }).title = "被改";
  assert.notEqual(store.groupBefore("1001", MAX, 1, true)[0]!.data.title, "被改");
  // 要的比记住的多: 读库并记住新页长
  n.page = 0;
  assert.equal(store.groupBefore("1001", MAX, 80, true).length, 80);
  assert.ok(n.page > 0);
});

test("#1741 触发时刻: 普通消息读过记住不再读库; 同 id 覆盖, 改正文, 清群后照读库给新值; 卡不记", async () => {
  const { store, n } = counted();
  const ev = new EvStore(store, () => undefined);
  const a = await ev.put(mk("x", "1001", "触发", undefined, 5000));
  const card = await ev.put({ ...mk("card", "1001", "卡", undefined, 6000), data: { title: "卡", card: { state: "done" } } } as unknown as Envelope);
  n.seq = 0;
  assert.equal(await ev.tsAt(a.seq), 5000);
  assert.equal(await ev.tsAt(a.seq), 5000);
  assert.equal(await ev.tsAt(card.seq), 6000);
  assert.equal(await ev.tsAt(card.seq), 6000);
  assert.equal(n.seq, 3, "普通消息只读一次, 卡每次照读");
  // 同 id 覆盖: 旧 seq 没了, 同 bySeq 给 0
  const b = await ev.put(mk("x", "1001", "改过", undefined, 7000));
  assert.equal(await ev.tsAt(a.seq), 0);
  assert.equal(await ev.tsAt(b.seq), 7000);
  // 原地改正文后照读库
  await ev.rewrite({ ...b, data: { title: "原地" } } as Envelope);
  n.seq = 0;
  assert.equal(await ev.tsAt(b.seq), 7000);
  assert.equal(n.seq, 1);
  await ev.clearGroup("1001", (await ev.head()) + 1);
  assert.equal(await ev.tsAt(b.seq), 0);
});

function memEdge(): LastEdge & { snap: () => LastSnap | null } {
  let snap: LastSnap | null = null;
  return { get: async () => snap, put: async (s) => void (snap = s), drop: async () => void (snap = null), snap: () => snap };
}

test("#1741 桥接: 冷唤醒拉回叠层 (memReset) 不再丢最近一回合的底, bridges 不全表读; 改旧落定行只换那一把令牌", async () => {
  const sql = memSql();
  const now = Date.now();
  const b = (gid: string, seq: number, x: Partial<Bridge> = {}): Bridge => ({ gid, seq, room: "r1", gateway: "gw", mid: `m${gid}${seq}`, state: "replied", reason: "", at: now - 5 * 60_000, done: now - 4 * 60_000, turn: "", live: "", ...x }) as Bridge;
  const gids = Array.from({ length: 30 }, (_, i) => `g${i}`);
  const hot = new CtxStore(sql);
  gids.forEach((g, i) => hot.bridge(b(g, 10 + i)));
  const edge = memEdge();
  await hot.lb.warm(edge);
  const want = hot.bridgeLatestMany(gids);
  await hot.lb.idle();
  assert.ok(edge.snap());
  const json: string[] = [];
  const exec = sql.exec.bind(sql);
  (sql as { exec: SqlStorage["exec"] }).exec = ((q: string, ...a: unknown[]) => (/json_each|ORDER BY seq DESC LIMIT 1/.test(q) && json.push(q), exec(q, ...(a as SqlStorageValue[])))) as SqlStorage["exec"];
  const cold = new CtxStore(sql);
  await cold.lb.warm(edge);
  cold.memReset();
  assert.deepEqual(cold.bridgeLatestMany(gids), want);
  assert.equal(json.length, 0, "底照用, 不读表");
  // 改一把令牌的旧落定行: 底只去掉它, 边缘重存, 不整份删
  cold.bridge(b("g3", 5, { done: now - 3 * 3_600_000, at: now - 3 * 3_600_000 }));
  await cold.lb.idle();
  assert.ok(edge.snap(), "边缘底还在");
  const again = new CtxStore(sql);
  await again.lb.warm(edge);
  json.length = 0;
  assert.deepEqual(again.bridgeLatestMany(gids), want);
  assert.ok(json.length <= 1, `只补读少数令牌: ${json.length}`);
});
