import assert from "node:assert/strict";
import { test } from "node:test";
import { ctxMention, type Envelope, type EventInput } from "@hx-aioa/protocol";
import { ownerWho } from "./chat-core";
import { G, MIN, setup, topicOf } from "./topic-core";
import type { TopicEdgeIO, TopicSnap } from "../src/topic/edge";

// #23965: 议题读缓存按群存边缘, 冷实例接上; 每条写路径 (热写与冷写) 之后接边缘读与整读逐字段一致, 冷读少读到两成内

type T = ReturnType<typeof setup>;
const LIST = `/api/v1/chats/${G}/topics`;
const ALL = `${LIST}?all=1`;
const BOT = { id: "bot:ci", name: "CI", type: "bot" };
const TOPIC_SQL = /topic_sum|FROM topic |FROM ev WHERE topic = \?/;

type Store = { useEdge(e: unknown): void; edgeIdle(): Promise<unknown> };
const topics = (t: T) => t.chats.topics as unknown as Store & Record<string, unknown>;

function fakeEdge(): TopicEdgeIO<unknown> & { m: Map<string, string> } {
  const m = new Map<string, string>();
  const get = async <X>(k: string) => (m.has(k) ? (JSON.parse(m.get(k)!) as X) : null);
  return {
    m,
    gen: async () => (await get<{ gen: string }>("gen"))?.gen ?? null,
    setGen: async (gen) => void m.set("gen", JSON.stringify({ gen })),
    get: (room) => get<TopicSnap<unknown>>(`r/${room}`),
    put: async (room, s) => void m.set(`r/${room}`, JSON.stringify(s)),
    drop: async (room) => void m.delete(`r/${room}`),
  };
}

// 换实例: 内存全丢 (边缘与代号还在), 等排着的边缘写落完
async function wake(t: T): Promise<void> {
  const s = topics(t);
  await s.edgeIdle();
  for (const k of ["per", "lists", "tried", "roomOf", "stale", "saving"]) (s[k] as Map<unknown, unknown> | Set<unknown>).clear();
  s.statReady = false;
  const eq = s.eq as { gen: string | null } | null;
  if (eq) eq.gen = null;
  // 外接令牌每分钟限速 (按自然分钟计数) 也在实例内存里: 一并清掉, 否则一条用例累计上百次 /ctx 读, 慢机器跨分钟时一半读成 429 而另一半不是
  (t.ctx as unknown as { rate: Map<string, unknown> }).rate.clear();
}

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
  const edge = fakeEdge();
  topics(t).useEdge(edge);
  const g = await t.grant({ kind: "room", channel: G });
  let ts = Date.now() + 86_400_000;
  const ids: number[] = [];
  for (let k = 0; k < 6; k++) {
    const seed = await Promise.all([0, 1].map(() => t.post("起点", { ts: (ts += MIN) })));
    const id = topicOf(await t.api(ownerWho, "POST", LIST, { title: `议题${k}`, anchor: seed[0]!.seq, seqs: seed.map((s) => s.seq) })).id;
    ids.push(id);
    for (let i = 0; i < 6; i++) await t.post(`第${i}条`, { topic: id, ts: (ts += MIN), ...(i % 2 ? { from: BOT } : {}), ...(k === 1 && i === 2 ? { mentions: [ctxMention(g.id)] } : {}) });
  }
  return { t, g, edge, ids, next: () => (ts += MIN) };
}

type B = Awaited<ReturnType<typeof build>>;
const view = async ({ t, g, ids }: B) => {
  const ok = async (path: string) => {
    const r = await g.req("GET", path);
    assert.equal(r.status, 200, `${path} ${JSON.stringify(r.body)}`);
    return r.body;
  };
  return [
    (await t.api(ownerWho, "GET", LIST)).body,
    (await t.api(ownerWho, "GET", ALL)).body,
    await ok(`/topics?room=${G}`),
    ...(await Promise.all(ids.slice(0, 3).map(async (id) => ((await ok(`/topics/${id}?format=json`)) as { topic?: unknown }).topic ?? null))),
  ];
};

// 接边缘的冷读 vs 不接边缘的整读 (真值)
async function same(b: B, why: string) {
  await wake(b.t);
  const fromEdge = await view(b);
  topics(b.t).useEdge(null);
  await wake(b.t);
  const truth = await view(b);
  topics(b.t).useEdge(b.edge);
  await wake(b.t);
  assert.deepEqual(fromEdge, truth, why);
}

test("冷实例接边缘: 列议题少读到两成内, 结果同整读", async () => {
  const b = await build();
  const { t } = b;
  await wake(t);
  const cold = await reads(t, () => view(b));
  await wake(t);
  const warm = await reads(t, () => view(b));
  console.log(`接边缘 ${warm.rows} 行 / 整读 ${cold.rows} 行`);
  assert.ok(warm.rows * 5 <= cold.rows, `接边缘 ${warm.rows} 行 / 整读 ${cold.rows} 行\n${warm.qs.join("\n")}`);
  await same(b, "起始");
});

for (const coldWrite of [false, true]) {
  test(`每条写路径之后接边缘读同整读 (${coldWrite ? "冷实例上写" : "热实例上写"})`, async () => {
    const b = await build();
    const { t, g, ids, next } = b;
    const step = async (why: string, fn: () => Promise<unknown> | unknown) => {
      await wake(t);
      await view(b); // 接上并回存
      if (coldWrite) await wake(t); // 写在还没接边缘的实例上
      await fn();
      await same(b, why);
    };
    let ev: Envelope | undefined;
    await step("新消息", async () => (ev = await t.post("会被覆盖", { topic: ids[0], ts: next(), from: BOT })));
    await step("覆盖", () => t.store.put({ ...t.store.get(ev!.id)!, ts: next(), data: { ...ev!.data, text: "覆盖后" } } as Envelope));
    await step("撤回", () => t.store.put({ ...t.store.get(ev!.id)!, deleted: { at: next(), by: "owner" } } as Envelope));
    await step("原地改正文", () => {
      const last = t.store.topicBefore(ids[1], Number.MAX_SAFE_INTEGER, 1)[0]!;
      t.store.rewrite({ ...last, source: { ...last.source, name: "改了名的发送者" } } as Envelope);
    });
    let m: Envelope | undefined;
    await step("新 @", async () => (m = await t.post("@ 一下", { topic: ids[3], ts: next(), mentions: [ctxMention(g.id)] })));
    await step("改掉 @", () => t.store.put({ ...t.store.get(m!.id)!, mentions: [], ts: next() } as Envelope));
    let loose: Envelope | undefined;
    let nid = 0;
    await step("新开议题收消息", async () => {
      loose = await t.post("群流 @", { ts: next(), mentions: [ctxMention(g.id)] });
      nid = topicOf(await t.api(ownerWho, "POST", LIST, { title: "新开", anchor: loose.seq, seqs: [loose.seq] })).id;
    });
    await step("撤回被收进议题的群流 @", () => t.store.put({ ...t.store.get(loose!.id)!, deleted: { at: next(), by: "owner" } } as Envelope));
    await step("改卡", () => t.api(ownerWho, "PATCH", `/api/v1/chats/${G}/topics/${nid}`, { title: "改卡" }));
    await step("结议题", () => t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics/${ids[2]}/close`, { status: "done", conclusion: "结了" }));
    let turn: Envelope | undefined;
    await step("回合卡", async () => {
      const input = { kind: "event", channel: G, topic: ids[1], ts: next(), dedupeKey: "turn:23965", data: { title: "回合", severity: "normal", card: { state: "going" } } } as unknown as EventInput;
      turn = await t.core.pipeline.fromInput(input, { source: BOT } as never);
    });
    await step("进行中原地落库", () => t.store.rewriteGoing({ ...turn!, ts: next(), data: { ...turn!.data, text: "中间版" } } as Envelope));
    await step("落定原地写", () => t.store.settleInPlace({ ...turn!, data: { ...turn!.data, card: { state: "done" } } } as Envelope));
    await step("攒满一批并写 (#1616)", async () => {
      for (let i = 0; i < 20; i++) await t.post(`批${i}`, { topic: ids[4], ts: next(), ...(i % 3 ? { from: BOT } : {}) });
    });
    await step("清群", () => t.store.clearGroup(G, Number.MAX_SAFE_INTEGER));
  });
}
