import assert from "node:assert/strict";
import { test } from "node:test";
import type { Envelope } from "@hx-aioa/protocol";
import { ownerWho } from "./chat-core";
import { G, MIN, T0, setup, topicOf } from "./topic-core";

// #1418: 议题汇总写时累计 (topic_stat, #1435 起由入库写), 与原来读时现算整段扫 ev 的结果逐字段一致

const BOB = { id: "user:bob", name: "Bob", type: "user", by: "bob" };
const BOT = { id: "bot:ci", name: "CI", type: "bot" };
const WHO = "COALESCE(json_extract(body, '$.by'), json_extract(body, '$.source.id'))";

type T = ReturnType<typeof setup>;
type Key = { n: number; last: number; first: number };

/** 原读法: 发进议题的按发送者分组; 收进来的按发送者取最早 seq。 */
function scan(t: T, id: number, collected: number[]) {
  const own = t.sql.exec<{ who: string } & Key>(`SELECT ${WHO} AS who, COUNT(*) AS n, MAX(ts) AS last, MIN(seq) AS first FROM ev WHERE topic = ? AND gone IS NULL GROUP BY who`, id).toArray();
  const col = t.sql.exec<{ who: string; first: number }>(`SELECT ${WHO} AS who, MIN(seq) AS first FROM ev WHERE seq IN (SELECT value FROM json_each(?)) AND gone IS NULL GROUP BY who`, JSON.stringify(collected)).toArray();
  return norm(own.map((r) => ({ src: 0, ...r })), col.map((r) => ({ src: 1, who: r.who, n: 0, last: 0, first: r.first })));
}

function kept(t: T, id: number) {
  const rows = t.chats.topics.stats([id]).map(({ row }) => ({ src: row.topic === null ? 1 : 0, who: row.who, n: row.n, last: row.last, first: row.first }));
  return norm(rows.filter((r) => r.src === 0), rows.filter((r) => r.src === 1));
}

const norm = (...parts: { src: number; who: string; n: number; last: number; first: number }[][]) =>
  parts.flat().map((r) => `${r.src}|${r.who}|${r.n}|${r.last}|${r.first}`).sort();

const edit = (t: T, ev: Envelope, patch: Partial<Envelope>) => t.store.put({ ...ev, ...patch });

test("回填: 汇总表建之前已有的议题消息与收进来的, 第一次列议题时一次补齐", async () => {
  const t = setup();
  const a = await t.post("白屏了", { ts: T0 });
  const b = await t.post("像缓存", { ts: T0 + MIN, from: BOB });
  const id = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "白屏", anchor: a.seq, seqs: [a.seq, b.seq] })).id;
  await t.post("我来看", { topic: id, ts: T0 + 2 * MIN, from: BOB });
  (t.chats.topics as unknown as { statReady: boolean }).statReady = false;
  t.sql.exec("DROP TABLE topic_stat");
  await t.post("发进来的第二条", { topic: id, ts: T0 + 3 * MIN });
  (t.chats.topics as unknown as { statReady: boolean }).statReady = false;
  assert.deepEqual(kept(t, id), scan(t, id, [a.seq, b.seq]));
});

test("写时累计: 新消息, 覆盖更新, 撤回, 删到首条与末条, 原地改正文, 与整段扫的结果一致", async () => {
  const t = setup();
  const a = await t.post("起点", { ts: T0, from: BOB });
  const id = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "汇总", anchor: a.seq, seqs: [a.seq] })).id;
  const check = (why: string) => assert.deepEqual(kept(t, id), scan(t, id, [a.seq]), why);
  check("刚开");
  const m1 = await t.post("一", { topic: id, ts: T0 + MIN });
  const m2 = await t.post("二", { topic: id, ts: T0 + 2 * MIN, from: BOB });
  const m3 = await t.post("三", { topic: id, ts: T0 + 3 * MIN });
  const m4 = await t.post("四", { topic: id, ts: T0 + 4 * MIN, from: BOT });
  check("发进来四条");
  edit(t, m1, { data: { ...m1.data, text: "一 (改)" } } as Partial<Envelope>);
  check("覆盖更新首条: 换了 seq");
  edit(t, m3, { deleted: { at: T0 + 5 * MIN, by: "owner" } } as Partial<Envelope>);
  check("撤回末条");
  edit(t, m2, { deleted: { at: T0 + 6 * MIN, by: "bob" } } as Partial<Envelope>);
  check("Bob 唯一一条撤回: 这人这行没了");
  t.store.rewrite({ ...m4, data: { ...m4.data, text: "四 (原地)" } } as Envelope);
  check("原地改正文");
  t.store.clearGroup(G, Number.MAX_SAFE_INTEGER);
  t.chats.topics.dropRoom(G);
  assert.deepEqual(kept(t, id), [], "清空群连议题一起删, 汇总不留");
});

test("列表接口: 人读不再扫 ev 里的议题消息, 只读汇总行与每个议题最新一条", async () => {
  const t = setup();
  const id = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "读行" })).id;
  for (let i = 0; i < 30; i++) await t.post(`第 ${i} 条`, { topic: id, ts: T0 + i * MIN, from: i % 2 ? BOB : undefined });
  await t.api(ownerWho, "GET", `/api/v1/chats/${G}/topics`);
  const seen: string[] = [];
  const exec = t.sql.exec.bind(t.sql);
  (t.sql as { exec: SqlStorage["exec"] }).exec = ((q: string, ...b: unknown[]) => (seen.push(q), exec(q, ...b))) as SqlStorage["exec"];
  const r = await t.api(ownerWho, "GET", `/api/v1/chats/${G}/topics`);
  const [tp] = (r.body as { topics: { count: number; people: { id: string }[] }[] }).topics;
  assert.equal(tp!.count, 30);
  assert.equal(tp!.people.length, 2);
  // #1450: 读 ev 只剩每个议题取最新一条 (沿 ev_topic 倒取 1 行) 那一句, 不分组扫议题消息
  const ev = seen.filter((q) => /FROM ev\b/.test(q));
  assert.ok(ev.length <= 1 && !ev.some((q) => /GROUP BY/.test(q)), `列表不该扫 ev: ${ev.join(" ; ")}`);
});
