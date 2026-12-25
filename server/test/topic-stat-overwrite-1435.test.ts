import assert from "node:assert/strict";
import { test } from "node:test";
import type { Envelope, EventInput } from "@hx-aioa/protocol";
import { ownerWho } from "./chat-core";
import { G, MIN, T0, setup, topicOf } from "./topic-core";
import { meterWrites } from "./write-meter";

// #1435: 覆盖更新 (删 + 插换 seq) 同议题同发送者不写 topic_stat; 一张回合卡 开张, 首段, 落定, 回执 只在开张写 1 行, 列表与整段扫一致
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
function card(t: T, topic: number, ts: number, data: Record<string, unknown>, deleted?: boolean) {
  const input = { kind: "event", channel: G, topic, ts, dedupeKey: "turn:1435", data: { title: "回合", severity: "normal", ...data } } as unknown as EventInput;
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

test("回合卡四次落库 (开张, 首段, 落定, 回执) topic_stat 只写开张 1 行, 列表与整段扫一致; 冷实例补正悬空的 first; 撤回照减", async () => {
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
  const rows = w.by.topic_stat ?? 0;
  assert.ok(rows <= 2, `一张回合卡写 topic_stat ${rows} 行`);
  assert.equal(rows, 1, "只有开张那条新消息写");
  // 覆盖不写库: 存的 first 还是开张那版的 seq (已被覆盖删掉), last 也停在开张; 读时核对补正
  const stored = () => t.sql.exec<{ first: number; last: number }>("SELECT first, last FROM topic_stat WHERE topic = ? AND src = 0 AND who = ?", id, BOT.id).one();
  assert.deepEqual({ ...stored() }, { first: open.seq, last: T0 + MIN }, "覆盖不写库, first 悬空");
  w.reset();
  assert.deepEqual(kept(t, id), scan(t, id), "与整段扫一致");
  assert.equal(stored().first, receipt.seq, "核对时把悬空的 first 写回");
  assert.equal(w.by.topic_stat, 1, "写回 1 行");
  await listMatches(t, id, "热实例");

  // 冷实例: 内存核对表全丢 (last 只在内存), 再核一次
  (t.chats.topics as unknown as { seen: Map<string, unknown> }).seen.clear();
  w.reset();
  assert.deepEqual(kept(t, id), scan(t, id), "冷实例: 与整段扫一致");
  assert.equal(w.by.topic_stat ?? 0, 0, "first 已对, 冷实例核对不写");
  await listMatches(t, id, "冷实例");
  const seen: string[] = [];
  const exec = t.sql.exec.bind(t.sql);
  (t.sql as { exec: SqlStorage["exec"] }).exec = ((q: string, ...b: unknown[]) => (seen.push(q), exec(q, ...b))) as SqlStorage["exec"];
  kept(t, id);
  (t.sql as { exec: SqlStorage["exec"] }).exec = exec;
  assert.ok(!seen.some((q) => /FROM ev\b/.test(q)), "核过的不再读 ev");

  // 原地改正文 (表情) 不写
  w.reset();
  t.store.rewrite({ ...receipt, data: { ...receipt.data, title: "回合 (原地)" } } as Envelope);
  assert.equal(w.by.topic_stat ?? 0, 0, "原地改正文不写");
  assert.deepEqual(kept(t, id), scan(t, id), "原地改正文后一致");

  // 撤回: 这个发送者唯一一条没了, 汇总行删掉
  w.reset();
  await card(t, id, T0 + 5 * MIN, { card: { state: "done", parts: [] } }, true);
  assert.ok((w.by.topic_stat ?? 0) > 0, "撤回照减");
  assert.deepEqual(kept(t, id), scan(t, id), "撤回后一致");
  assert.ok(!kept(t, id).some((k) => k.startsWith(`${BOT.id}|`)), "撤回后这人这行没了");
  await listMatches(t, id, "撤回后");
});
