import assert from "node:assert/strict";
import { test } from "node:test";
import { ctxMention, threadStep, type Thread, type ThreadInbox, type ThreadList, type ThreadRead, type ThreadSaid, type Topic } from "@hx-aioa/protocol";
import { askAnswered, askOpened, readThread, threadById } from "../src/ctx/thread";
import { threadSchema } from "../src/ctx/thread-store";
import { THREAD_ROUTES } from "../src/ctx/thread-api";
import { call, ownerWho } from "./chat-core";
import { G, setup, topicOf } from "./topic-core";

// #2425 协作线程: 本地与云 Agent 同一协议会诊, 离线补投与 cid 幂等, 接力超深不再静默
type Fwd = { grant: { id: string }; text: string; seq: number };
const tick = () => new Promise((r) => setTimeout(r, 30));
const PACKET = { goal: "查清登录页白屏的根因", acceptance: ["给出根因与复现步骤", "附一条能跑的命令与退出码"], done_so_far: "看了控制台 404", constraints: ["不改线上配置"] };

async function world() {
  const t = setup();
  threadSchema(t.sql);
  const forwarded: Fwd[] = [];
  // 桥接 (云 Agent 网关) 的替身: 转给云 Agent 的就是群里那条线程消息的正文
  const forward = { plugin: "test", run: async (x: Fwd) => (forwarded.push(x), { handled: true }) };
  Object.assign(t.core, { l2a: { aspects: (p: string) => (p === "agent.mention.forward" ? [forward] : []) } });
  const topic = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "登录页白屏" })).id;
  const local = await t.grant({ kind: "room", channel: G });
  const cloud = await t.grant({ kind: "room", channel: G });
  t.ctx.store.update({ ...t.ctx.store.grant(cloud.id)!, name: "Hark", kind: "cloud-user", product: "hark", target: { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p" } });
  return { t, topic, local, cloud, forwarded };
}

test("会诊端到端: 本地 Agent 经 listen, 云 Agent 经桥接, request → ack(复述) → question / answer → result{evidence} → accept, 结论写回议题卡", async () => {
  const { t, topic, local, cloud, forwarded } = await world();
  const opened = await local.req("POST", `/topics/${topic}/threads`, { to: "Hark", mode: "consult", packet: PACKET, cid: "c1" });
  assert.equal(opened.status, 200, JSON.stringify(opened.body));
  const th = (opened.body as ThreadSaid).thread;
  assert.deepEqual([th.mode, th.state, th.from, th.to, th.hop, th.round], ["consult", "requested", local.id, cloud.id, 1, 1]);
  await tick();
  assert.match(forwarded.at(-1)?.text ?? "", new RegExp(`\\[协作 ${th.id} · 会诊 · 请求 #1\\]\\n目标: 查清登录页白屏的根因`), "云 Agent 经桥接收到 request 与交接包");
  assert.equal(forwarded.at(-1)?.grant.id, cloud.id);
  const say = (g: typeof local, body: object) => g.req("POST", `/threads/${th.id}/msgs`, body);
  assert.equal((await say(cloud, { kind: "ack", restate: "目标是找出白屏根因, 验收是根因加复现与一条带退出码的命令" })).status, 200);
  await tick();
  const heard = (await local.req("GET", `/listen?wait=0&cursor=0`)).body;
  assert.match(heard.trigger?.text ?? "", /会诊 · 复述 #2\]\n复述: 目标是找出白屏根因/, "本地 Agent 经 listen 触发包收到复述");
  assert.equal((await say(local, { kind: "question", text: "只在 Safari 上白屏吗?" })).status, 200);
  await tick();
  assert.match(forwarded.at(-1)?.text ?? "", /追问 #3\]\n只在 Safari 上白屏吗/);
  assert.equal((await say(cloud, { kind: "answer", re: 3, text: "Chrome 也白屏, 是 CDN 回源 404" })).status, 200);
  assert.equal((await say(cloud, { kind: "result", text: "根因: 静态资源 hash 不一致", evidence: [{ kind: "test", ref: "curl -fsS https://x/app.js", exit: 22 }] })).status, 200);
  const early = await say(local, { kind: "accept", re: 4 });
  assert.equal(early.status, 409, "accept 的 re 要指向 result");
  const done = await say(local, { kind: "accept", re: 5 });
  assert.equal(done.status, 200);
  assert.deepEqual([(done.body as ThreadSaid).thread.state, (done.body as ThreadSaid).thread.round], ["accepted", 3], "发起方在接收方之后再开口算新一轮: 请求, 追问, 接受");
  const story = (t.chats.topics.get(topic) as Topic).card.story ?? "";
  assert.match(story, new RegExp(`协作 ${th.id} \\(会诊 助手 → Hark\\) 结论: 根因: 静态资源 hash 不一致 证据: test curl`), "结论写回议题卡来龙去脉");
  const read = (await local.req("GET", `/threads/${th.id}`)).body as ThreadRead;
  assert.deepEqual(read.entries.map((e) => e.kind), ["request", "ack", "question", "answer", "result", "accept"]);
  assert.ok(read.entries.every((e) => e.ev && t.store.bySeq(e.ev)?.topic === topic), "每一步都落成议题里的一条消息");
  const web = (await call(t.core, THREAD_ROUTES, ownerWho, "GET", `/api/v1/chats/${G}/topics/${topic}/threads`)).body as unknown as ThreadList;
  assert.deepEqual(web.threads.map((x) => [x.id, x.fromName, x.toName, x.state]), [[th.id, "助手", "Hark", "accepted"]], "人在议题页的协作分段读得到");
  const tl = (await call(t.core, THREAD_ROUTES, ownerWho, "GET", `/api/v1/chats/${G}/threads/${th.id}`)).body as unknown as ThreadRead;
  assert.equal(tl.entries.length, 6, "点开是类型化时间线");
  assert.equal((await cloud.req("POST", `/threads/${th.id}/msgs`, { kind: "progress", text: "还在" })).status, 409, "接受后线程结束");
  assert.equal((await local.req("POST", `/topics/${topic}/threads`, { to: "Hark", mode: "consult", packet: PACKET, cid: "c1" })).body.dup, true, "同 cid 重开回同一条");
});

test("离线补投: 本地 Agent 断开期间收 2 条, 取信箱按 seq 补到, 再取为空; 同 cid 重发只落一条; request 回 ack 前一直在", async () => {
  const { topic, local, cloud } = await world();
  const peer = local;
  const th = ((await cloud.req("POST", `/topics/${topic}/threads`, { to: peer.id, mode: "delegate", packet: PACKET })).body as ThreadSaid).thread;
  const box = async () => ((await peer.req("POST", "/threads/inbox", {})).body as ThreadInbox).entries.map((e) => [e.thread, e.seq, e.kind]);
  assert.deepEqual(await box(), [[th.id, 1, "request"]]);
  assert.deepEqual(await box(), [[th.id, 1, "request"]], "没回 ack 前 request 一直在");
  assert.equal((await peer.req("POST", `/threads/${th.id}/msgs`, { kind: "ack", restate: "我来查根因并给复现" })).status, 200);
  assert.deepEqual(await box(), [], "回了 ack 就送达了");
  const q1 = await cloud.req("POST", `/threads/${th.id}/msgs`, { kind: "question", text: "先看 CDN 吗?", cid: "q1" });
  const again = await cloud.req("POST", `/threads/${th.id}/msgs`, { kind: "question", text: "先看 CDN 吗?", cid: "q1" });
  assert.equal(again.body.dup, true);
  assert.equal((again.body as ThreadSaid).entry.seq, (q1.body as ThreadSaid).entry.seq, "同 cid 重发回同一个 seq");
  await cloud.req("POST", `/threads/${th.id}/msgs`, { kind: "question", text: "日志在哪?", cid: "q2" });
  assert.deepEqual(await box(), [[th.id, 3, "question"], [th.id, 4, "question"]], "重连后按 seq 补到, 重发的只一条");
  assert.deepEqual(await box(), [], "取过就送达");
});

test("接力超深: 5 层 Agent 接力不再静默, 账本出一条 escalate hop (影子期), 议题留系统消息, 断链照旧", async () => {
  const t = setup();
  threadSchema(t.sql);
  const topic = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "接力" })).id;
  const gs = [];
  for (let i = 0; i < 6; i++) gs.push(await t.grant({ kind: "room", channel: G }));
  let cause = (await t.post("@1 开始", { topic, mentions: [ctxMention(gs[0]!.id)] })).seq;
  for (let i = 0; i < 5; i++) {
    const r = await gs[i]!.req("POST", "/send", { room: G, text: `第 ${i + 1} 层`, mentions: [ctxMention(gs[i + 1]!.id)], cause, topic });
    assert.equal(r.status, 200);
    cause = r.body.seq;
  }
  assert.equal(t.store.bySeq(cause)?.hop, 5);
  const last = await gs[5]!.req("GET", `/listen?wait=0&cursor=${cause - 1}`);
  assert.equal(last.body.idle, true, "影子期断链照旧: 第 6 个收不到");
  await tick();
  const list = (await gs[0]!.req("GET", `/topics/${topic}/threads`)).body as ThreadList;
  assert.deepEqual(list.escalations.map((e) => [e.why, e.seq, e.hop, e.shadow]), [["hop", cause, 5, true]], "账本里一条影子升级");
  const notes = t.store.groupBefore(G, Number.MAX_SAFE_INTEGER, 500).filter((e) => e.kind === "event" && e.topic === topic && e.data.systemLine && /接力超过 4 层已停, 请改用协作线程/.test(e.data.title ?? ""));
  assert.equal(notes.length, 1, "议题里留了一条系统消息");
  await gs[5]!.req("GET", `/listen?wait=0&cursor=${cause - 1}`);
  await tick();
  assert.equal(((await gs[0]!.req("GET", `/topics/${topic}/threads`)).body as ThreadList).escalations.length, 1, "同一条只记一次");
});

test("ctx ask 走线程: 发出记成不挂议题的会诊线程, 回复记成 answer", async () => {
  const { t, local } = await world();
  const g = t.ctx.store.grant(local.id)!;
  askOpened(t.core, g, { messageId: "m9", gateway: "gw", agentId: "a1" }, "额度还剩多少?");
  askAnswered(t.core, "m9", "还剩 80%");
  askAnswered(t.core, "m9", "重复的不再记");
  const r = readThread(t.core, threadById(t.core, "ask:m9")!, 0);
  assert.deepEqual([r.thread.topic, r.thread.mode, r.thread.state, r.thread.toName], [0, "consult", "answered", "a1"]);
  assert.deepEqual(r.entries.map((e) => [e.kind, e.kind === "answer" ? e.text : ""]), [["request", ""], ["answer", "还剩 80%"]]);
});

test("状态转移表: 评审只能由接收方接受或驳回, 委派的结果只能由接收方交, 结束后不能再发", () => {
  const base: Thread = { id: "t1", topic: 1, mode: "review", from: "a", to: "b", state: "acked", seq: 2, round: 1, hop: 1, packet: { ...PACKET, decisions: [], open_questions: [], artifacts: [], grants: [], acceptance: [] }, at: 0, last: 0 };
  const has = (n: number) => (n === 1 ? "request" : undefined);
  assert.equal(threadStep(base, { kind: "accept", re: 1 }, "a", "b", has).ok, false, "发起方不能自评");
  assert.deepEqual(threadStep(base, { kind: "reject", re: 1, why: "没测" }, "b", "b", has), { ok: true, value: { state: "rejected", round: 1 } });
  assert.equal(threadStep(base, { kind: "result", text: "x", evidence: [] }, "b", "b", has).ok, false, "评审不交产物");
  const del = { ...base, mode: "delegate" as const };
  assert.equal(threadStep(del, { kind: "result", text: "x", evidence: [{ kind: "pr", ref: "#1" }] }, "a", "b", has).ok, false, "结果只能接收方交");
  assert.equal(threadStep({ ...del, state: "accepted" }, { kind: "progress", text: "x" }, "b", "a", has).ok, false);
});
