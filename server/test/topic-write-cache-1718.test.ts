import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_READ_UNTIL_HEADER } from "@hx-aioa/protocol";
import { handleCtx } from "../src/ctx/route";
import { BASE, OWNER_UID, ownerWho } from "./chat-core";
import { G, MIN, setup, topicOf } from "./topic-core";

// #1718: 改卡, 结议题, 开议题之后群级议题表与计数在内存里现算, 列议题不再重读议题表与 COUNT; 读议题的防护按令牌留内存, 同一请求只算一次任务群

type T = ReturnType<typeof setup>;
const LIST = `/api/v1/chats/${G}/topics`;
const ALL = `${LIST}?all=1`;
const ROOM_SQL = /FROM topic WHERE room/;
const CAUSE_SQL = /FROM ctx_cause/;

async function reads(t: T, re: RegExp, fn: () => Promise<unknown>): Promise<string[]> {
  const orig = t.sql.exec.bind(t.sql);
  const qs: string[] = [];
  (t.sql as { exec: unknown }).exec = (q: string, ...b: unknown[]) => (re.test(q) && qs.push(q), orig(q, ...b));
  try {
    await fn();
  } finally {
    (t.sql as { exec: unknown }).exec = orig;
  }
  return qs;
}

// 换实例: 议题内存全丢, 下一次列议题整读库 (真值)
function wake(t: T): void {
  const s = t.chats.topics as unknown as Record<string, Map<unknown, unknown> | Set<unknown> | boolean>;
  for (const k of ["per", "lists", "marks", "pend", "tried", "roomOf"]) (s[k] as Map<unknown, unknown>).clear();
  s.statReady = false;
}

async function grant(t: T) {
  const r = await t.ctx.store.issue(OWNER_UID, { kind: "local", name: "助手", scope: { kind: "room", channel: G }, perms: ["read"], ttlMs: 86_400_000 });
  t.ctx.store.join(t.ctx.store.grant(r.grant.id)!);
  const get = async (path: string) => {
    const url = new URL(`${BASE}/api/v1/ctx${path}${path.includes("?") ? "&" : "?"}format=json`);
    const res = await handleCtx(t.core, new Request(url, { headers: { Authorization: `Bearer ${r.token}` } }), url);
    return { status: res.status, until: res.headers.get(CTX_READ_UNTIL_HEADER), body: (await res.json()) as unknown };
  };
  return { id: r.grant.id, get };
}

test("改卡, 结议题, 开议题, 撤回改卡之后列议题不读议题表与计数, 结果同整读", async () => {
  const t = setup();
  const g = await grant(t);
  const ids: number[] = [];
  for (let k = 0; k < 5; k++) {
    const seed = await t.post(`起点${k}`, { ts: Date.now() - (10 - k) * MIN });
    ids.push(topicOf(await t.api(ownerWho, "POST", LIST, { title: `议题${k}`, anchor: seed.seq, seqs: [seed.seq] })).id);
  }
  await t.api(ownerWho, "POST", `${LIST}/${ids[4]}/close`, { status: "done", conclusion: "先结一个" });
  const view = async () => [(await t.api(ownerWho, "GET", LIST)).body, (await t.api(ownerWho, "GET", ALL)).body, (await g.get(`/topics?room=${G}`)).body, (await g.get(`/topics?room=${G}&all=1`)).body];
  const steps: [string, () => Promise<unknown>][] = [
    ["改卡", () => t.api(ownerWho, "PATCH", `${LIST}/${ids[1]}`, { title: "改了标题" })],
    ["结议题", () => t.api(ownerWho, "POST", `${LIST}/${ids[2]}/close`, { status: "done", conclusion: "结了" })],
    ["开议题", async () => t.api(ownerWho, "POST", LIST, { title: "新开的", anchor: (await t.post("新起点")).seq })],
    ["撤回改卡", () => t.api(ownerWho, "POST", `${LIST}/${ids[1]}/edits/1/revert`, {})],
    ["结了再改卡", () => t.api(ownerWho, "PATCH", `${LIST}/${ids[2]}`, { title: "结了也能改" })],
  ];
  wake(t);
  await view();
  for (const [why, fn] of steps) {
    const r = (await fn()) as { status: number };
    assert.ok(r.status < 300, `${why}: ${JSON.stringify(r)}`);
    const qs = await reads(t, ROOM_SQL, async () => {
      const hot = await view();
      wake(t);
      const truth = await view();
      assert.deepEqual(hot, truth, why);
    });
    // 热的那一遍不读; 换实例之后的整读每种列法读一次 (开着的, 全部, 计数)
    assert.equal(qs.length, 3, `${why}: 热实例又读了议题表\n${qs.join("\n")}`);
  }
});

test("读议题的防护: 任务群与到期一次算出, 热实例不读 ctx_cause; 回应与回应头同冷读", async () => {
  const t = setup();
  const g = await grant(t);
  const seed = await t.post("起点");
  const id = topicOf(await t.api(ownerWho, "POST", LIST, { title: "议题", anchor: seed.seq, seqs: [seed.seq] })).id;
  const at = await t.post("@ 了一下");
  t.ctx.store.noteCause(g.id, G, { seq: at.seq, hop: 0 });
  const cm = (t.ctx.store as unknown as { cm: { drop(gid?: string): void } }).cm;
  const read = () => g.get(`/topics/${id}`);
  cm.drop();
  let cold: Awaited<ReturnType<typeof read>> | undefined;
  const first = await reads(t, CAUSE_SQL, async () => void (cold = await read()));
  assert.equal(first.length, 1, `冷读 ctx_cause 只读一次\n${first.join("\n")}`);
  assert.ok(Number(cold!.until) > Date.now(), `有任务群时带到期时刻: ${cold!.until}`);
  let hot: Awaited<ReturnType<typeof read>> | undefined;
  assert.deepEqual(await reads(t, CAUSE_SQL, async () => void (hot = await read())), [], "热实例不读 ctx_cause");
  assert.deepEqual(hot, cold);
  // 写点同步: 旧 seq 不换新 seq (同 upsert 的 WHERE), 新群加进来, 吊销丢掉; 每一步都同冷读
  const later = await t.post("又 @ 了一下");
  for (const [why, fn] of [
    ["新触发", () => t.ctx.store.noteCause(g.id, G, { seq: later.seq, hop: 0 })],
    ["旧触发不回写", () => t.ctx.store.noteCause(g.id, G, { seq: at.seq, hop: 1 })],
    ["别的群", () => t.ctx.store.noteCause(g.id, "1002", { seq: later.seq, hop: 0 })],
  ] as [string, () => void][]) {
    fn();
    const now = Date.now();
    const recent = async (seq: number) => (await t.store.bySeq(seq))?.ts ?? 0;
    const mem = await t.ctx.store.tasksOf(g.id, now, recent);
    cm.drop();
    assert.deepEqual(mem, await t.ctx.store.tasksOf(g.id, now, recent), why);
  }
  assert.ok(t.ctx.store.revoke(OWNER_UID, g.id));
  assert.deepEqual(await t.ctx.store.tasksOf(g.id, Date.now(), async () => Date.now()), { rooms: [], until: 0 }, "吊销后内存跟着丢");
});
