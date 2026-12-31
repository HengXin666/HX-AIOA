import assert from "node:assert/strict";
import { test } from "node:test";
import { ctxSourceId, threadTransferOwner, threadWriteback, type ThreadSaid, type Topic } from "@hx-aioa/protocol";
import { threadSchema } from "../src/ctx/thread-store";
import { ownerWho } from "./chat-core";
import { G, setup, topicOf } from "./topic-core";

// #2501 (补 #2425): 线程结论写回议题卡的 delivery / acceptance, 评审的 accept 写 passes, 移交 ack 后换负责人
const PACKET = { goal: "修登录页白屏", acceptance: ["给出根因与复现步骤", "附一条能跑的命令与退出码"], done_so_far: "", constraints: [] };
const tick = () => new Promise((r) => setTimeout(r, 30));

async function world() {
  const t = setup();
  threadSchema(t.sql);
  const forward = { plugin: "test", run: async () => ({ handled: true }) };
  Object.assign(t.core, { l2a: { aspects: (p: string) => (p === "agent.mention.forward" ? [forward] : []) } });
  const topic = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "登录页白屏" })).id;
  const local = await t.grant({ kind: "room", channel: G });
  const cloud = await t.grant({ kind: "room", channel: G });
  t.ctx.store.update({ ...t.ctx.store.grant(cloud.id)!, name: "Hark", kind: "cloud-user", product: "hark", target: { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p" } });
  const card = () => t.chats.topics.get(topic) as Topic;
  const patch = (body: object) => t.api(ownerWho, "PATCH", `/api/v1/chats/${G}/topics/${topic}`, body);
  const open = async (mode: string, packet: object = PACKET) => {
    const r = await local.req("POST", `/topics/${topic}/threads`, { to: "Hark", mode, packet });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return (r.body as ThreadSaid).thread.id;
  };
  const say = async (g: typeof local, id: string, body: object) => {
    const r = await g.req("POST", `/threads/${id}/msgs`, body);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    await tick();
    return r.body as ThreadSaid;
  };
  return { t, topic, local, cloud, card, patch, open, say };
}

test("委派 accept: 结果证据进 delivery (已有的不覆盖), 交接包验收进 acceptance 只附证据不改 passes, 来龙去脉照旧加一行", async () => {
  const w = await world();
  const at = Date.now();
  await w.patch({ delivery: [{ kind: "pr", ref: "#12", state: "merged", at }], acceptance: [{ id: "a1", text: "给出根因与复现步骤", passes: "unknown" }] });
  const id = await w.open("delegate");
  await w.say(w.cloud, id, { kind: "ack", restate: "我来修白屏, 验收是根因与一条带退出码的命令" });
  const evidence = [{ kind: "pr", ref: "#12" }, { kind: "pr", ref: "#13", url: "https://github.com/o/r/pull/13" }, { kind: "test", ref: "pnpm test", exit: 0 }, { kind: "test", ref: "curl -fsS https://x/app.js", exit: 22 }];
  await w.say(w.cloud, id, { kind: "result", text: "CDN 回源 hash 不一致, 已修", evidence });
  await w.say(w.local, id, { kind: "accept", re: 3 });
  const c = w.card();
  assert.deepEqual(c.delivery?.map((d) => [d.kind, d.ref, d.state, d.url ?? ""]), [
    ["pr", "#12", "merged", ""],
    ["pr", "#13", "accepted", "https://github.com/o/r/pull/13"],
    ["test", "pnpm test", "passed", ""],
    ["test", "curl -fsS https://x/app.js", "failed", ""],
  ], "同 kind+ref 的已有交付不动, 新的按证据进");
  assert.deepEqual(c.acceptance?.map((a) => [a.id, a.text, a.passes]), [["a1", "给出根因与复现步骤", "unknown"], [`${id}-2`, "附一条能跑的命令与退出码", "unknown"]], "同文的对上, 没有的新增; 干活方不改 passes");
  assert.ok(c.acceptance?.every((a) => a.evidence?.includes(`协作 ${id} 结果 #3`)), "每条验收附上这条结果作证据");
  assert.match(c.card.story ?? "", new RegExp(`协作 ${id} \\(委派 助手 → Hark\\) 结论: CDN 回源 hash 不一致`));
  assert.ok(c.lastProgressAt, "交付变了算真进展");
});

test("评审 accept: 交接包列的验收写 passes=yes (by 是评审方, 走验收路径); 没列时是议题卡上全部未通过的", async () => {
  const w = await world();
  await w.patch({ acceptance: [{ id: "a1", text: "给出根因与复现步骤", passes: "unknown" }, { id: "a2", text: "附一条能跑的命令与退出码", passes: "unknown" }, { id: "a3", text: "两端截图", passes: "unknown" }] });
  const id = await w.open("review", { ...PACKET, acceptance: ["给出根因与复现步骤"] });
  await w.say(w.cloud, id, { kind: "ack", restate: "我评审根因与复现" });
  await w.say(w.cloud, id, { kind: "accept", re: 1 });
  const by = ctxSourceId(w.cloud.id);
  assert.deepEqual(w.card().acceptance?.map((a) => [a.id, a.passes, a.by ?? ""]), [["a1", "yes", by], ["a2", "unknown", ""], ["a3", "unknown", ""]]);
  assert.match(w.card().card.story ?? "", new RegExp(`协作 ${id} \\(评审 助手 → Hark\\) 接受: 给出根因与复现步骤`));
  const all = await w.open("review", { ...PACKET, acceptance: [] });
  await w.say(w.cloud, all, { kind: "ack", restate: "我评审全部验收" });
  await w.say(w.cloud, all, { kind: "accept", re: 2 });
  assert.deepEqual(w.card().acceptance?.map((a) => a.passes), ["yes", "yes", "yes"], "全部通过, 证据链的验收环变绿");
  const closed = await w.patch({ state: "closed" });
  assert.equal(closed.status, 200, "全部验收通过后主人能把议题进已结");
});

test("委派里干活方不能借写回改 passes: 结果 accept 后 passes 仍是原来的", () => {
  const thread = { id: "t1", mode: "delegate" as const, packet: { ...PACKET, decisions: [], open_questions: [], artifacts: [], grants: [] } };
  const result = { kind: "result" as const, text: "好了", evidence: [], thread: "t1", seq: 3, from: "b", at: 0 };
  const out = threadWriteback({ thread, result, accept: { kind: "accept", re: 3, thread: "t1", seq: 4, from: "a", at: 0 }, topic: { acceptance: [{ id: "x", text: "给出根因与复现步骤", passes: "no" }], card: {} } }, { names: { from: "A", to: "B" }, by: "ctx:a", now: 1 });
  assert.deepEqual(out.acceptance?.map((a) => [a.id, a.passes]), [["x", "no"], ["t1-2", "unknown"]]);
  assert.equal(out.delivery, undefined, "没有证据不动 delivery");
});

test("移交: 接收方 ack 后负责人换成接收方, parent 记发起方, 租约按原时长顺延; 负责人已被改成别人时不动", async () => {
  const w = await world();
  const from = ctxSourceId(w.local.id);
  const to = ctxSourceId(w.cloud.id);
  const now = Date.now();
  await w.patch({ owner: { id: from, name: "助手", lease: now + 3_600_000, at: now } });
  const id = await w.open("transfer");
  assert.equal(w.card().owner?.id, from, "ack 前不换");
  await w.say(w.cloud, id, { kind: "ack", restate: "我接手修白屏" });
  const o = w.card().owner!;
  assert.deepEqual([o.id, o.name, o.parent], [to, "Hark", from]);
  assert.ok(o.lease - (o.at ?? 0) === 3_600_000, "租约时长不变, 从接手时刻起算");
  await w.patch({ owner: { id: from, name: "助手", lease: 0 } });
  const second = await w.open("transfer");
  await w.patch({ owner: { id: "user:someone", name: "别人", lease: 0 } });
  await w.say(w.cloud, second, { kind: "ack", restate: "我接手" });
  assert.equal(w.card().owner?.id, "user:someone", "负责人已不是发起方就不改");
  assert.deepEqual(threadTransferOwner({ from, to, toName: "Hark", now: 5 }), { owner: { id: to, name: "Hark", lease: 0, parent: from, at: 5 } }, "原来没有负责人: 直接给接收方, 不设租约");
});
