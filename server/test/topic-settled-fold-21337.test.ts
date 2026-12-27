import assert from "node:assert/strict";
import { test } from "node:test";
import { ownerWho } from "./chat-core";
import { G, MIN, setup, topicOf } from "./topic-core";

// #21337: 结了的议题待并 (水位后不满 8 条) 冷读装出后当场并进汇总写回, 之后的冷读只读汇总 1 行, 不再沿 ev_topic 重读; 列表与改前逐字段相同

type T = ReturnType<typeof setup>;
const LIST = `/api/v1/chats/${G}/topics`;
const ALL = `${LIST}?all=1`;
const BOT = { id: "bot:ci", name: "CI", type: "bot" };
const PENDING = /FROM ev WHERE topic = \? AND seq > \?/;
const SUM_PUT = /^INSERT INTO topic_sum/;

const wake = (t: T) => ((t.chats.topics as unknown as { statReady: boolean }).statReady = false);

async function watch(t: T, fn: () => Promise<unknown>): Promise<{ pending: number; puts: number; out: unknown }> {
  const orig = t.sql.exec.bind(t.sql);
  let pending = 0;
  let puts = 0;
  (t.sql as { exec: unknown }).exec = (q: string, ...b: unknown[]) => {
    const c = orig(q, ...b);
    if (PENDING.test(q)) pending += c.toArray().length;
    if (SUM_PUT.test(q)) puts++;
    return c;
  };
  try {
    const out = await fn();
    return { pending, puts, out };
  } finally {
    (t.sql as { exec: unknown }).exec = orig;
  }
}

async function build() {
  const t = setup();
  let ts = Date.now() + 86_400_000;
  const ids: number[] = [];
  for (let k = 0; k < 3; k++) {
    const seed = await t.post("起点", { ts: (ts += MIN) });
    const id = topicOf(await t.api(ownerWho, "POST", LIST, { title: `议题${k}`, anchor: seed.seq, seqs: [seed.seq] })).id;
    ids.push(id);
    for (let i = 0; i < 3; i++) await t.post(`第${i}条`, { topic: id, ts: (ts += MIN), ...(i % 2 ? { from: BOT } : {}) });
  }
  return { t, ids, next: () => (ts += MIN) };
}

const list = async (t: T) => (await t.api(ownerWho, "GET", ALL)).body;

test("结了的议题冷读并进汇总一次, 之后冷读不再读待并, 列表不变", async () => {
  const { t, ids } = await build();
  await t.api(ownerWho, "POST", `${LIST}/${ids[0]}/close`, { status: "done", conclusion: "结了" });
  await t.api(ownerWho, "POST", `${LIST}/${ids[1]}/close`, { status: "done", conclusion: "也结了" });
  wake(t);
  const first = await watch(t, () => list(t));
  const before = first.out;
  assert.equal(first.puts, 2, "两个结了的议题各写回 1 行");
  wake(t);
  const again = await watch(t, () => list(t));
  assert.equal(again.puts, 0, "并过的不再写");
  assert.ok(again.pending < first.pending, `待并读 ${first.pending} -> ${again.pending}`);
  assert.ok(again.pending > 0, "进行中的议题照旧读待并");
  wake(t);
  assert.deepEqual(await list(t), before, "并进汇总后冷读与改前相同");
});

test("并过之后再来消息与撤回, 热读冷读一致", async () => {
  const { t, ids, next } = await build();
  await t.api(ownerWho, "POST", `${LIST}/${ids[0]}/close`, { status: "done", conclusion: "结了" });
  wake(t);
  await list(t);
  const ev = await t.post("结了又来一条", { topic: ids[0], ts: next(), from: BOT });
  const warm = await list(t);
  wake(t);
  assert.deepEqual(await list(t), warm, "新消息");
  const old = t.store.topicBefore(ids[0], ev.seq, 1)[0]!;
  t.store.put({ ...t.store.get(old.id)!, deleted: { at: next(), by: "owner" } } as never);
  const warm2 = await list(t);
  wake(t);
  assert.deepEqual(await list(t), warm2, "撤回并进汇总的一条");
});
