import assert from "node:assert/strict";
import { test } from "node:test";
import { ctxMention, type Envelope, type EventInput } from "@hx-aioa/protocol";
import { ownerWho } from "./chat-core";
import { G, MIN, setup, topicOf } from "./topic-core";

// #1524: 议题列表按议题内存缓存; 热实例重复列 0 行读, 一个议题有动静只重读它; 每条写路径之后与冷读 (模拟唤醒) 逐字段一致

type T = ReturnType<typeof setup>;
const LIST = `/api/v1/chats/${G}/topics`;
const ALL = `${LIST}?all=1`;
const BOT = { id: "bot:ci", name: "CI", type: "bot" };
const TOPIC_SQL = /topic_stat|FROM topic |json_each\(\?\) j JOIN ev/;

const wake = (t: T) => ((t.chats.topics as unknown as { statReady: boolean }).statReady = false);

// 记录 fn 期间议题相关语句读出的行数
async function reads(t: T, fn: () => Promise<unknown>): Promise<{ rows: number; qs: string[] }> {
  const orig = t.sql.exec.bind(t.sql);
  let rows = 0;
  const qs: string[] = [];
  (t.sql as { exec: unknown }).exec = (q: string, ...b: unknown[]) => {
    const c = orig(q, ...b);
    if (TOPIC_SQL.test(q)) ((rows += c.toArray().length), qs.push(q));
    return c;
  };
  try {
    await fn();
  } finally {
    (t.sql as { exec: unknown }).exec = orig;
  }
  return { rows, qs };
}

async function build() {
  const t = setup();
  const g = await t.grant({ kind: "room", channel: G });
  let ts = Date.now() + 86_400_000; // 晚于开议题时刻, last 才看得出消息时间
  const ids: number[] = [];
  for (let k = 0; k < 4; k++) {
    const seed = await Promise.all([0, 1].map(() => t.post("起点", { ts: (ts += MIN) })));
    const id = topicOf(await t.api(ownerWho, "POST", LIST, { title: `议题${k}`, anchor: seed[0]!.seq, seqs: seed.map((s) => s.seq) })).id;
    ids.push(id);
    for (let i = 0; i < 6; i++) await t.post(`第${i}条`, { topic: id, ts: (ts += MIN), ...(i % 2 ? { from: BOT } : {}), ...(k === 1 && i === 2 ? { mentions: [ctxMention(g.id)] } : {}) });
  }
  return { t, g, ids, next: () => (ts += MIN) };
}

// 热读 (走缓存) 与冷读 (模拟唤醒后整读) 对比: 人读两种口径, 外接令牌读带 mine
async function same(t: T, g: Awaited<ReturnType<T["grant"]>>, why: string) {
  const warm = [(await t.api(ownerWho, "GET", LIST)).body, (await t.api(ownerWho, "GET", ALL)).body, (await g.req("GET", `/topics?room=${G}`)).body];
  wake(t);
  const cold = [(await t.api(ownerWho, "GET", LIST)).body, (await t.api(ownerWho, "GET", ALL)).body, (await g.req("GET", `/topics?room=${G}`)).body];
  assert.deepEqual(warm, cold, why);
}

test("热实例重复列 0 行读; 一个议题来新消息只重读它, 议题表不重读", async () => {
  const { t, ids, next } = await build();
  const cold = await reads(t, () => t.api(ownerWho, "GET", ALL));
  assert.ok(cold.rows > 15, `冷读 ${cold.rows}`);
  const again = await reads(t, () => t.api(ownerWho, "GET", ALL));
  assert.equal(again.rows, 0, again.qs.join("\n"));
  await t.post("新的一条", { topic: ids[2], ts: next(), from: BOT });
  const one = await reads(t, () => t.api(ownerWho, "GET", ALL));
  assert.ok(one.rows > 0 && one.rows * 2 < cold.rows, `只重读一个议题: ${one.rows} / 冷读 ${cold.rows}`);
  assert.ok(!one.qs.some((q) => q.startsWith("SELECT body FROM topic WHERE room")), "消息不动议题表");
  // 改卡 (议题表写) 在缓存的议题表里现算 (#1718), 议题表与汇总都不重读
  await t.api(ownerWho, "PATCH", `/api/v1/chats/${G}/topics/${ids[0]}`, { title: "改了名" });
  const patched = await reads(t, () => t.api(ownerWho, "GET", ALL));
  assert.ok(!patched.qs.some((q) => q.startsWith("SELECT body FROM topic WHERE room")), "改卡后议题表不重读");
  assert.equal(topicOf({ body: { topic: ((await t.api(ownerWho, "GET", ALL)).body as { topics: { id: number; title: string }[] }).topics.find((x) => x.id === ids[0]) } }).title, "改了名");
});

test("每条写路径之后热读与冷读一致: 新消息, 覆盖, 撤回, 表情原地改, @ 与撤回 @, 改卡, 结议题, 新开议题收消息, 清群", async () => {
  const { t, g, ids, next } = await build();
  await same(t, g, "起始");
  const ev = await t.post("会被覆盖", { topic: ids[0], ts: next(), from: BOT });
  await same(t, g, "新消息");
  t.store.put({ ...ev, ts: next(), data: { ...ev.data, text: "覆盖后" } } as Envelope);
  await same(t, g, "覆盖");
  t.store.put({ ...t.store.get(ev.id)!, deleted: { at: next(), by: "owner" } } as Envelope);
  await same(t, g, "撤回");
  const last = t.store.topicBefore(ids[1], Number.MAX_SAFE_INTEGER, 1)[0]!;
  t.store.rewrite({ ...last, source: { ...last.source, name: "改了名的发送者" } } as Envelope);
  await same(t, g, "原地改正文");
  const m = await t.post("@ 一下", { topic: ids[3], ts: next(), mentions: [ctxMention(g.id)] });
  await same(t, g, "新 @");
  t.store.put({ ...t.store.get(m.id)!, mentions: [], ts: next() } as Envelope);
  await same(t, g, "改掉 @");
  // 群流消息带 @ 被收进议题后撤回, 要扫收了它的议题
  const loose = await t.post("群流 @", { ts: next(), mentions: [ctxMention(g.id)] });
  const nid = topicOf(await t.api(ownerWho, "POST", LIST, { title: "新开", anchor: loose.seq, seqs: [loose.seq] })).id;
  await same(t, g, "新开议题收消息");
  t.store.put({ ...t.store.get(loose.id)!, deleted: { at: next(), by: "owner" } } as Envelope);
  await same(t, g, "撤回被收进议题的群流 @");
  await t.api(ownerWho, "PATCH", `/api/v1/chats/${G}/topics/${nid}`, { title: "改卡" });
  await same(t, g, "改卡");
  await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics/${ids[2]}/close`, { status: "done", conclusion: "结了" });
  await same(t, g, "结议题");
  // 回合卡同一个去重键: 进行中原地落库 (改 ts) 与落定原地写
  const input = { kind: "event", channel: G, topic: ids[1], ts: next(), dedupeKey: "turn:1524", data: { title: "回合", severity: "normal", card: { state: "going" } } } as unknown as EventInput;
  const turn = await t.core.pipeline.fromInput(input, { source: BOT } as never);
  await same(t, g, "回合卡");
  t.store.rewriteGoing({ ...turn, ts: next(), data: { ...turn.data, text: "中间版" } } as Envelope);
  await same(t, g, "进行中原地落库");
  t.store.settleInPlace({ ...turn, data: { ...turn.data, card: { state: "done" } } } as Envelope);
  await same(t, g, "落定原地写");
  t.store.clearGroup(G, Number.MAX_SAFE_INTEGER);
  await same(t, g, "清群");
});
