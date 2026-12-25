import assert from "node:assert/strict";
import { test } from "node:test";
import type { Envelope, EventInput } from "@hx-aioa/protocol";
import { ownerWho } from "./chat-core";
import { G, MIN, T0, setup, topicOf } from "./topic-core";
import { meterWrites } from "./write-meter";

// #1435: 覆盖更新 (删 + 插换 seq) 同议题同发送者不加减 topic_stat; 一张回合卡 开张, 首段, 落定, 回执 只在开张写 1 行, 列表与整段扫一致
// #1450: 覆盖的是这人在议题里的首条时 first 当场改到下一条 (每次 1 行), 列表不再读时核 ev
const BOT = { id: "bot:ci", name: "CI", type: "bot" };
const WHO = "COALESCE(json_extract(body, '$.by'), json_extract(body, '$.source.id'))";

type T = ReturnType<typeof setup>;
type Key = { who: string; n: number; last: number; first: number };

function scan(t: T, id: number): string[] {
  return t.sql.exec<Key>(`SELECT ${WHO} AS who, COUNT(*) AS n, MAX(ts) AS last, MIN(seq) AS first FROM ev WHERE topic = ? AND gone IS NULL GROUP BY who`, id).toArray().map((r) => `${r.who}|${r.n}|${r.last}|${r.first}`).sort();
}

function kept(t: T, id: number): string[] {
  return t.chats.topics.stats([id]).filter(({ row }) => row.topic !== null).map(({ row: r }) => `${r.who}|${r.n}|${r.last}|${r.first}`).sort();
}

// 回合卡一版: 同一个去重键, 发进议题
function card(t: T, topic: number, ts: number, data: Record<string, unknown>, deleted?: boolean, key = "turn:1435") {
  const input = { kind: "event", channel: G, topic, ts, dedupeKey: key, data: { title: "回合", severity: "normal", ...data } } as unknown as EventInput;
  return t.core.pipeline.fromInput(input, { source: BOT } as never).then((ev: Envelope) => (deleted ? t.store.put({ ...ev, deleted: { at: ts, by: "owner" } } as Envelope) : ev));
}

// 列表接口: 条数, 最新时间, 参与者 (开的人在前, 其余按首条 seq) 与整段扫推出来的一致
async function listMatches(t: T, id: number, why: string) {
  const rows = t.sql.exec<Key>(`SELECT ${WHO} AS who, COUNT(*) AS n, MAX(ts) AS last, MIN(seq) AS first FROM ev WHERE topic = ? AND gone IS NULL GROUP BY who`, id).toArray();
  const r = await t.api(ownerWho, "GET", `/api/v1/chats/${G}/topics`);
  const tp = (r.body as { topics: { id: number; by: string; count: number; last: number; collected: number[]; people: { id: string }[] }[] }).topics.find((x) => x.id === id)!;
  assert.equal(tp.count, rows.reduce((n, x) => n + x.n, 0) + tp.collected.length, `${why}: count`);
  assert.equal(tp.last, Math.max(t.chats.topics.get(id)!.last, ...rows.map((x) => x.last)), `${why}: last`);
  const order = rows.sort((a, b) => a.first - b.first).map((x) => x.who).filter((w) => w !== tp.by);
  assert.deepEqual(tp.people.map((p) => p.id), [tp.by, ...order], `${why}: people`);
}

test("回合卡四次落库 (开张, 首段, 落定, 回执): 首条覆盖当场改 first, 不是首条的只写开张 1 行; 列表与整段扫一致; 冷实例不读时核; 撤回照减", async () => {
  const t = setup();
  const id = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "回合" })).id;
  await t.post("先说一句", { topic: id, ts: T0 });
  await t.api(ownerWho, "GET", `/api/v1/chats/${G}/topics`);
  const w = meterWrites(t.sql);
  const open = await card(t, id, T0 + MIN, { card: { state: "going", parts: [] } });
  const body = await card(t, id, T0 + 2 * MIN, { card: { state: "going", parts: [{ type: "markdown", text: "第一段" }] } });
  const done = await card(t, id, T0 + 3 * MIN, { card: { state: "done", parts: [{ type: "markdown", text: "答完" }] } });
  const receipt = await card(t, id, T0 + 4 * MIN, { card: { state: "done", parts: [{ type: "markdown", text: "答完" }] }, receipt: { read: 1 } });
  assert.ok(open.seq < body.seq && body.seq < done.seq && done.seq < receipt.seq, "四版都落库换了 seq");
  assert.equal(t.store.since(0, 100).filter((e) => e.id === open.id).length, 1, "库里只剩最新一版");
  const stored = () => t.sql.exec<{ first: number; last: number }>("SELECT first, last FROM topic_stat WHERE topic = ? AND src = 0 AND who = ?", id, BOT.id).one();
  // 这张卡是 BOT 在议题里的首条: 三次覆盖各把 first 改到新的一版 (#1450), last 不写, 列表时由议题最新一条补
  assert.equal(w.by.topic_stat ?? 0, 4, "开张 1 行 + 三次覆盖各改 first 1 行");
  assert.deepEqual({ ...stored() }, { first: receipt.seq, last: T0 + MIN }, "first 当场改对, last 不随覆盖写库");
  assert.deepEqual(kept(t, id), scan(t, id), "与整段扫一致");
  await listMatches(t, id, "热实例");

  // 同一个 BOT 的第二张卡: 不是它的首条, 覆盖不写, 只有开张 1 行
  w.reset();
  await card(t, id, T0 + 6 * MIN, { card: { state: "going", parts: [] } }, false, "turn:1435b");
  await card(t, id, T0 + 7 * MIN, { card: { state: "going", parts: [{ type: "markdown", text: "第一段" }] } }, false, "turn:1435b");
  await card(t, id, T0 + 8 * MIN, { card: { state: "done", parts: [{ type: "markdown", text: "答完" }] } }, false, "turn:1435b");
  assert.equal(w.by.topic_stat ?? 0, 1, "不是首条: 只有开张那条新消息写");
  assert.deepEqual(kept(t, id), scan(t, id), "第二张卡后一致");

  // 冷实例: 没有内存汇总要重攒, 列表语句数不变, 不写
  (t.chats.topics as unknown as { statReady: boolean }).statReady = false;
  w.reset();
  assert.deepEqual(kept(t, id), scan(t, id), "冷实例: 与整段扫一致");
  assert.equal(w.by.topic_stat ?? 0, 0, "冷实例列表不写");
  await listMatches(t, id, "冷实例");
  const seen: string[] = [];
  const exec = t.sql.exec.bind(t.sql);
  (t.sql as { exec: SqlStorage["exec"] }).exec = ((q: string, ...b: unknown[]) => (seen.push(q), exec(q, ...b))) as SqlStorage["exec"];
  kept(t, id);
  (t.sql as { exec: SqlStorage["exec"] }).exec = exec;
  assert.ok(seen.filter((q) => /FROM ev\b/.test(q)).length <= 1, "读 ev 只有取议题最新一条那一句");

  // 原地改正文 (表情) 不写
  w.reset();
  t.store.rewrite({ ...receipt, data: { ...receipt.data, title: "回合 (原地)" } } as Envelope);
  assert.equal(w.by.topic_stat ?? 0, 0, "原地改正文不写");
  assert.deepEqual(kept(t, id), scan(t, id), "原地改正文后一致");

  // 撤回: 这个发送者的两张卡都撤回, 汇总行删掉
  w.reset();
  await card(t, id, T0 + 9 * MIN, { card: { state: "done", parts: [] } }, true);
  assert.ok((w.by.topic_stat ?? 0) > 0, "撤回照减");
  assert.deepEqual(kept(t, id), scan(t, id), "撤回一张后一致");
  await card(t, id, T0 + 10 * MIN, { card: { state: "done", parts: [] } }, true, "turn:1435b");
  assert.deepEqual(kept(t, id), scan(t, id), "撤回后一致");
  assert.ok(!kept(t, id).some((k) => k.startsWith(`${BOT.id}|`)), "撤回后这人这行没了");
  await listMatches(t, id, "撤回后");
});
