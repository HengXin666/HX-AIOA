import assert from "node:assert/strict";
import { test } from "node:test";
import { ctxMention, TOPIC_PEOPLE_MAX, type Envelope, type EventInput } from "@hx-aioa/protocol";
import { EventStore, type TailEdge, type TailSnap } from "../src/store";
import { ownerWho } from "./chat-core";
import { memSql } from "./sql";
import { G, MIN, T0, setup, topicOf } from "./topic-core";
import { meterWrites } from "./write-meter";

// #1761: 议题汇总每议题一行 (冷读每议题 1 行, 不读每议题最新一条), 写路径当场改内存不作废 (热实例来新消息后 0 行);
// 总览尾巴容量不够只补读首条之前缺的那段, 清墓碑不整删尾巴。读行按语句返回行数近似 CF rowsRead (workerd 实测见 topic-sum-bench.ts)

type T = ReturnType<typeof setup>;
const LIST = `/api/v1/chats/${G}/topics`;
const WHO = "COALESCE(json_extract(body, '$.by'), json_extract(body, '$.source.id'))";
const SUM_SQL = /FROM topic_sum/;
const PENDING_SQL = /FROM ev WHERE topic = \? AND seq > \?/;
const senders = (k: number) => ({ id: `bot:a${k}`, name: `A${k}`, type: "bot" });

async function reads(t: T, fn: () => Promise<unknown>): Promise<{ q: string; rows: number }[]> {
  const orig = t.sql.exec.bind(t.sql);
  const log: { q: string; rows: number }[] = [];
  (t.sql as { exec: unknown }).exec = (q: string, ...b: unknown[]) => {
    const c = orig(q, ...b);
    if (/^\s*select\b/i.test(q)) log.push({ q, rows: c.toArray().length });
    return c;
  };
  try {
    await fn();
  } finally {
    (t.sql as { exec: unknown }).exec = orig;
  }
  return log;
}
const rowsOf = (log: { q: string; rows: number }[], re: RegExp) => log.filter((x) => re.test(x.q)).reduce((n, x) => n + x.rows, 0);

// 换实例: 议题内存全丢
function wake(t: T): void {
  const s = t.chats.topics as unknown as Record<string, Map<unknown, unknown> | boolean>;
  for (const k of ["per", "lists", "tried", "roomOf"]) (s[k] as Map<unknown, unknown>).clear();
  s.statReady = false;
}

// 整段扫 ev 推出的列表真值: 条数, last, 参与者顺序
function truth(t: T, id: number, by: string, last0: number, collected: number) {
  const own = t.sql.exec<{ who: string; n: number; last: number; first: number }>(`SELECT ${WHO} AS who, COUNT(*) AS n, MAX(ts) AS last, MIN(seq) AS first FROM ev WHERE topic = ? AND gone IS NULL GROUP BY who`, id).toArray();
  return { count: own.reduce((n, r) => n + r.n, 0) + collected, last: Math.max(last0, ...own.map((r) => r.last)), people: [by, ...own.sort((a, b) => a.first - b.first).map((r) => r.who).filter((w) => w !== by)].slice(0, TOPIC_PEOPLE_MAX) };
}

async function build(topics: number, per: number, nSenders: number) {
  const t = setup();
  const g = await t.grant({ kind: "room", channel: G });
  let ts = T0;
  const ids: number[] = [];
  for (let k = 0; k < topics; k++) {
    const seed = await t.post("起点", { ts: (ts += MIN) });
    const id = topicOf(await t.api(ownerWho, "POST", LIST, { title: `议题${k}`, anchor: seed.seq, seqs: [seed.seq] })).id;
    ids.push(id);
    for (let i = 0; i < per; i++) await t.post(`第${i}条`, { topic: id, ts: (ts += MIN), from: senders(i % nSenders), ...(i === 2 ? { mentions: [ctxMention(g.id)] } : {}) });
  }
  return { t, g, ids, next: () => (ts += MIN) };
}

test("冷读列议题: 汇总每议题 1 行, 不随发送者数涨, 不读每议题最新一条; 结果同整段扫", async () => {
  for (const nSenders of [2, 12]) {
    const { t, g, ids } = await build(6, 30, nSenders);
    wake(t);
    const log = await reads(t, () => t.api(ownerWho, "GET", LIST));
    assert.equal(rowsOf(log, SUM_SQL), ids.length, `${nSenders} 个发送者: 每议题 1 行`);
    assert.ok(rowsOf(log, PENDING_SQL) <= ids.length * 7, `待并不到 8 条: ${rowsOf(log, PENDING_SQL)}`);
    assert.equal(log.filter((x) => /topic_stat|json_each\(\?\) j JOIN ev/.test(x.q)).length, 0, "不读多行汇总与每议题最新一条");
    // 反证: 旧的多行汇总 (每议题每发送者一行) 在这份数据上要读多少行
    const legacy = t.sql.exec<{ n: number }>(`SELECT COUNT(*) AS n FROM (SELECT DISTINCT topic, ${WHO} FROM ev WHERE topic IS NOT NULL AND gone IS NULL)`).one().n;
    assert.ok(legacy >= ids.length * Math.min(nSenders, 30), `旧做法按发送者 ${legacy} 行`);
    const list = (await t.api(ownerWho, "GET", LIST)).body as { topics: { id: number; by: string; last: number; count: number; collected: number[]; people: { id: string }[] }[] };
    for (const tp of list.topics) {
      const want = truth(t, tp.id, tp.by, t.chats.topics.get(tp.id)!.last, tp.collected.length);
      assert.deepEqual({ count: tp.count, last: tp.last, people: tp.people.map((p) => p.id) }, want, `议题 ${tp.id}`);
    }
    const mine = (await g.req("GET", `/topics?room=${G}`)).body.topics as { mine?: boolean }[];
    assert.ok(mine.every((x) => x.mine === true), "@ 过它的议题标 mine");
  }
});

test("热实例: 议题里来新消息, 覆盖, 撤回之后列议题与读议题 0 行汇总读; 反证: 当场作废 (旧做法) 要重读", async () => {
  const { t, g, ids, next } = await build(4, 10, 3);
  await t.api(ownerWho, "GET", LIST);
  const ev = await t.post("新的一条", { topic: ids[1], ts: next(), from: senders(7) });
  await t.store.put({ ...ev, ts: next(), data: { ...ev.data, text: "改" } } as Envelope);
  await t.post("又一条", { topic: ids[1], ts: next() });
  const hot = await reads(t, async () => (await t.api(ownerWho, "GET", LIST), await g.req("GET", `/topics/${ids[1]}`)));
  assert.equal(rowsOf(hot, SUM_SQL) + rowsOf(hot, PENDING_SQL), 0, hot.map((x) => x.q).join("\n"));
  const tp1 = t.chats.topics.get(ids[1]!)!;
  const want = truth(t, tp1.id, tp1.by, tp1.last, 1);
  const got = ((await t.api(ownerWho, "GET", LIST)).body as { topics: { id: number; count: number; last: number }[] }).topics.find((x) => x.id === ids[1])!;
  assert.deepEqual({ count: got.count, last: got.last }, { count: want.count, last: want.last }, "内存并上的同整段扫");
  t.chats.topics.forget(ids[1]);
  const again = await reads(t, () => t.api(ownerWho, "GET", LIST));
  assert.ok(rowsOf(again, SUM_SQL) === 1 && rowsOf(again, PENDING_SQL) > 0, "作废后重读这一个议题");
});

test("原地改的回合卡 (中间版, 落定) 当场改 last; 冷读同热读同整段扫; 写只在已并进汇总时 1 行", async () => {
  const { t, ids, next } = await build(2, 9, 2);
  const id = ids[0]!;
  const BOT = { id: "bot:turn", name: "回合", type: "bot" };
  const input = { kind: "event", channel: G, topic: id, ts: next(), dedupeKey: "turn:1761", data: { title: "回合", severity: "normal", card: { state: "going", parts: [{ type: "markdown", text: "第一段" }] } } } as unknown as EventInput;
  const open = await t.core.pipeline.fromInput(input, { source: BOT } as never);
  // 再来 8 条把这张卡并进汇总 (水位越过它)
  for (let i = 0; i < 8; i++) await t.post(`后来${i}`, { topic: id, ts: next() });
  const w = meterWrites(t.sql);
  const done = t.store.settleInPlace({ ...open, ts: next() + 10 * MIN, data: { ...open.data, card: { state: "done", parts: [{ type: "markdown", text: "答完" }] } } } as Envelope);
  assert.ok(done, "原地落定");
  assert.equal(w.by.topic_sum ?? 0, 1, "已并进汇总: 改 last 写 1 行");
  const list = async () => ((await t.api(ownerWho, "GET", LIST)).body as { topics: { id: number; last: number; count: number }[] }).topics.find((x) => x.id === id)!;
  const hot = await list();
  wake(t);
  const cold = await list();
  assert.deepEqual(hot, cold, "热读同冷读");
  const tp = t.chats.topics.get(id)!;
  assert.equal(cold.last, truth(t, id, tp.by, tp.last, 1).last, "last 同整段扫");
});

// 假的 Cache API: 存 JSON 串, 每次取出来是新对象
function fakeEdge(): TailEdge {
  let body: string | null = null;
  return { get: async () => (body ? (JSON.parse(body) as TailSnap) : null), put: async (s) => void (body = JSON.stringify(s)), drop: async () => void (body = null) };
}
const msg = (i: number, deleted?: number) => ({ id: `m${i}`, seq: 0, ts: T0 + i * 1000, kind: "event", channel: "g", source: { id: "x", name: "x" }, priority: "worth_reading", data: { title: `第${i}条`, severity: "info" }, ...(deleted ? { deleted: { at: deleted, by: "x" } } : {}) }) as unknown as Envelope;

function tailStore(edge: TailEdge | null = null) {
  const sql = memSql();
  const store = new EventStore(sql, (fn) => fn(), edge);
  for (let i = 0; i < 1500; i++) store.put(msg(i));
  const log: { q: string; rows: number }[] = [];
  const exec = sql.exec.bind(sql);
  (sql as { exec: unknown }).exec = (q: string, ...b: unknown[]) => {
    const c = exec(q, ...b);
    if (/^\s*select\b/i.test(q) && /\bFROM ev\b/.test(q)) log.push({ q, rows: c.toArray().length });
    return c;
  };
  const cold = () => Object.assign(store as unknown as Record<string, unknown>, { tail: null, tailCap: 0 });
  return { store, sql, log, cold, rows: () => log.splice(0).reduce((n, x) => n + x.rows, 0) };
}

test("总览尾巴: 先读 300 条再要 1000 条只补读 700 条 (不再整段读 1000), 结果同整段读; 反证: 没尾巴整读注明原因", async () => {
  const s = tailStore();
  s.cold();
  await s.store.latest(300);
  assert.equal(s.rows(), 300);
  const got = await s.store.latest(1000);
  const reads = s.log.slice();
  assert.equal(s.rows(), 700, reads.map((x) => x.q).join("\n"));
  assert.ok(reads.every((x) => /WHERE seq < \?/.test(x.q)), "只读首条之前缺的那段");
  const full = new EventStore(memSql(), (fn) => fn());
  for (let i = 0; i < 1500; i++) full.put(msg(i));
  assert.deepEqual(got.map((e) => e.id), full.recent(1000).map((e) => e.id));
  s.cold();
  await s.store.latest(1000);
  assert.ok(s.log.some((x) => /ORDER BY seq DESC LIMIT \? \/\* tail cold \*\//.test(x.q)), "没尾巴才整读, 语句尾注明原因");
  assert.equal(s.rows(), 1000);
});

test("冷实例接上容量小的快照: 补增量与缺的旧段, 不整段读; 清过期墓碑不在尾巴里就不删快照", async () => {
  const edge = fakeEdge();
  const s = tailStore(edge);
  s.cold();
  await s.store.latest(300); // 整读 300 并存快照 (容量 300)
  await s.store.edgeIdle();
  for (let i = 1500; i < 1510; i++) s.store.put(msg(i));
  s.rows();
  s.cold();
  const got = await s.store.latest(1000);
  const n = s.rows();
  assert.ok(n <= 1 + 10 + 700, `MAX(seq) 1 行 + 新来 10 行 + 缺的 700 行, 实际 ${n}`);
  assert.equal(got.length, 1000);
  assert.equal(got.at(-1)!.id, "m1509");
  await s.store.edgeIdle();
  // 撤回已久的墓碑被清掉: 尾巴去掉它并补一条旧的, 快照随尾巴写回不删, 下一次冷读只补增量
  s.store.put({ ...msg(3, T0), seq: 0 } as Envelope);
  s.store.put(msg(1510));
  const old = s.store.recent(1000).map((e) => e.id);
  assert.ok(s.store.pruneTombstones(T0 + 1) >= 1);
  const now = s.store.recent(1000).map((e) => e.id);
  assert.ok(!now.includes("m3") && old.includes("m3"), "清掉的墓碑从尾巴里去掉");
  assert.deepEqual(now, new EventStore(s.sql, (fn) => fn()).recent(1000).map((e) => e.id), "补上一条旧的, 同整段读");
  await s.store.edgeIdle();
  s.rows();
  s.cold();
  await s.store.latest(1000);
  assert.ok(s.rows() < 50, "快照还在, 冷读不整段读");
});
