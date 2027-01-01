import assert from "node:assert/strict";
import { test } from "node:test";
import { ctxMention, escalateRcpts, parseThreadMsg, topicThreadsView, type ThreadClaimed, type ThreadInbox, type ThreadList, type ThreadRead, type ThreadSaid } from "@hx-aioa/protocol";
import { hubThreadSend } from "../src/ctx/idle-run";
import { hubThreadEscalate } from "../src/ctx/thread";
import { threadSchema } from "../src/ctx/thread-store";
import { ownerWho } from "./chat-core";
import { G, setup, topicOf } from "./topic-core";

// #2545 (L5 #2419): 线程 escalate 多收件人: 各自进信箱, 议题里 @ 全部, 账本带各收件人已读与接手; L5 第一级发给全部总调度
const NOW = 100 * 3_600_000;
const PACKET = { goal: "查清登录页白屏的根因", acceptance: ["给出根因"], done_so_far: "", constraints: [] };

async function world() {
  const t = setup();
  threadSchema(t.sql);
  const topic = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "登录页白屏" })).id;
  const [a, b, pm1, pm2, pm3] = [await t.grant({ kind: "room", channel: G }), await t.grant({ kind: "room", channel: G }), await t.grant({ kind: "room", channel: G }), await t.grant({ kind: "room", channel: G }), await t.grant({ kind: "room", channel: G })];
  const opened = await a!.req("POST", `/topics/${topic}/threads`, { to: b!.id, mode: "consult", packet: PACKET });
  assert.equal(opened.status, 200, JSON.stringify(opened.body));
  return { t, topic, a: a!, b: b!, pm1: pm1!, pm2: pm2!, pm3: pm3!, id: (opened.body as ThreadSaid).thread.id };
}

const escOf = async (w: Awaited<ReturnType<typeof world>>) => ((await w.a.req("GET", `/topics/${w.topic}/threads`)).body as ThreadList).escalations[0]!;
const inboxOf = async (g: { req: (m: string, p: string, b?: unknown) => Promise<{ body: unknown }> }) => ((await g.req("POST", "/threads/inbox", {})).body as ThreadInbox).entries.map((e) => [e.kind, e.seq]);

test("协议: escalateRcpts 旧数据只有 to, 多收件人取 rcpts; parseThreadMsg 收 rcpts 多于一个才写", () => {
  assert.deepEqual(escalateRcpts({ to: "ctx:a" }), ["ctx:a"]);
  assert.deepEqual(escalateRcpts({ to: "ctx:a", rcpts: ["ctx:a", "ctx:b"] }), ["ctx:a", "ctx:b"]);
  assert.deepEqual(escalateRcpts({}), []);
  const p = parseThreadMsg({ kind: "escalate", why: "manual", rcpts: ["ctx:a", "ctx:b"] });
  assert.ok(p.ok && p.value.kind === "escalate" && p.value.to === "ctx:a" && p.value.rcpts?.length === 2);
  const one = parseThreadMsg({ kind: "escalate", why: "manual", to: "ctx:a", rcpts: ["ctx:a"] });
  assert.ok(one.ok && one.value.kind === "escalate" && one.value.rcpts === undefined);
});

test("Hub 第一级发给全部总调度: 议题那条 @ 全部, 每个总调度的信箱都有, 账本 rcpts 与各自已读随信箱变", async () => {
  const w = await world();
  const to = [ctxMention(w.pm1.id), ctxMention(w.pm2.id)];
  const seq = await hubThreadSend(w.t.core, { key: "wait_cycle:x", kind: "wait_cycle", room: G, topic: w.topic, thread: w.id, to, text: "请总调度拍板: 等待环", hub: { level: 1, stances: [], options: [] } }, NOW);
  assert.ok(seq && seq > 0);
  const ev = (await w.t.core.store.bySeqs([seq!]))[0]!;
  assert.deepEqual([...(ev.mentions ?? [])].sort(), [...to].sort(), "议题里那条 @ 全部总调度");
  let esc = await escOf(w);
  assert.deepEqual([esc.to, esc.rcpts, esc.tseq], [to[0], to, 2]);
  assert.deepEqual(esc.reads?.map((r) => r.read), [false, false]);
  assert.deepEqual(await inboxOf(w.pm1), [["escalate", 2]]);
  assert.deepEqual(await inboxOf(w.pm2), [["escalate", 2]], "第二个总调度也进信箱");
  assert.deepEqual(await inboxOf(w.pm2), [], "取过一次算送达");
  esc = await escOf(w);
  assert.deepEqual(esc.reads?.map((r) => r.read), [true, true]);
  assert.equal(esc.claim, undefined);
});

test("接手: 收件人先到先得, 第二个 409, 自己重复回 dup, 不是收件人 404; 议题留提示 @ 其余收件人; 两端文字带收件人与接手", async () => {
  const w = await world();
  const to = [ctxMention(w.pm1.id), ctxMention(w.pm2.id), ctxMention(w.pm3.id)];
  await hubThreadEscalate(w.t.core, w.id, { why: "pingpong", to, text: "请总调度拍板: 乒乓" }, NOW);
  const v0 = topicThreadsView((await w.a.req("GET", `/topics/${w.topic}/threads`)).body as ThreadList).escalations[0]!;
  assert.match(v0.rcpts ?? "", /^收件人: .+ 未读 · .+ 未读 · .+ 未读$/);
  assert.deepEqual([v0.claim, v0.claimed], ["待接手", false]);
  const read = await w.pm2.req("GET", `/threads/${w.id}`);
  assert.equal(read.status, 200, "升级收件人不是线程一方也能读");
  assert.equal((read.body as ThreadRead).entries.at(-1)!.kind, "escalate");
  const ok = await w.pm2.req("POST", `/threads/${w.id}/claim`, {});
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  const c = (ok.body as ThreadClaimed).escalation;
  assert.equal(c.claim?.by, w.pm2.id);
  assert.deepEqual(c.reads?.map((r) => r.read), [false, true, false], "读过与接手的算已读");
  assert.equal(((await w.pm2.req("POST", `/threads/${w.id}/claim`, {})).body as ThreadClaimed).dup, true);
  const late = await w.pm1.req("POST", `/threads/${w.id}/claim`, {});
  assert.equal(late.status, 409);
  assert.match(JSON.stringify(late.body), /已由 .+ 接手/);
  assert.equal((await w.b.req("POST", `/threads/${w.id}/claim`, {})).status, 404, "线程一方但不是收件人");
  assert.equal((await w.pm1.req("GET", `/threads/t_none`)).status, 404);
  const v1 = topicThreadsView((await w.a.req("GET", `/topics/${w.topic}/threads`)).body as ThreadList).escalations[0]!;
  assert.match(v1.claim ?? "", / 接手$/);
  assert.equal(v1.claimed, true);
  const evs = await w.t.core.store.bySeqs(Array.from({ length: 10 }, (_, i) => c.seq + 1 + i));
  const notes = evs.find((x) => /接手了升级 \(乒乓, 线程 /.test(JSON.stringify(x)));
  assert.ok(notes, `议题里有接手提示: ${JSON.stringify(evs).slice(0, 300)}`);
  assert.deepEqual([...(notes.mentions ?? [])].sort(), [ctxMention(w.pm1.id), ctxMention(w.pm3.id)].sort(), "提示只 @ 其余收件人");
});

test("手动升级: thread.escalate.route 给 rcpts 就发给全部; 单收件人的旧路径账本不带 rcpts, 两端文字只多收件人一项", async () => {
  const w = await world();
  const all = [ctxMention(w.pm1.id), ctxMention(w.pm3.id)];
  Object.assign(w.t.core, { l2a: { aspects: (p: string) => (p === "thread.escalate.route" ? [{ plugin: "t", run: async () => ({ to: all[0], rcpts: all }) }] : []) } });
  const r = await w.b.req("POST", `/threads/${w.id}/escalate`, { why: "manual", text: "拿不准" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const e = (r.body as ThreadSaid).entry;
  assert.ok(e.kind === "escalate" && e.to === all[0]);
  assert.deepEqual(e.kind === "escalate" ? e.rcpts : null, all);
  assert.deepEqual(await inboxOf(w.pm3), [["escalate", 2]]);
  const w2 = await world();
  await hubThreadEscalate(w2.t.core, w2.id, { why: "rounds", to: [ctxMention(w2.pm1.id)], text: "超轮" }, NOW);
  const one = await escOf(w2);
  assert.deepEqual([one.rcpts, one.reads?.length], [undefined, 1]);
  assert.equal(await hubThreadEscalate(w2.t.core, w2.id, { why: "rounds", to: [], text: "x" }, NOW), null, "没有收件人不发");
});

test("ui.topic.threads 升级行: 收件人与已读, 接手标签; 影子与旧记录不带 (安卓 TopicThreadsEscShotTest 同口径)", () => {
  const reads = [{ id: "ctx:a", name: "总调度甲", read: true }, { id: "ctx:b", name: "总调度乙", read: true }, { id: "ctx:c", name: "总调度丙", read: false }];
  const base = { room: "r", topic: 9, hop: 1, thread: "t9a1" };
  const v = topicThreadsView({
    threads: [],
    escalations: [
      { ...base, id: 12, why: "pingpong", at: 1, seq: 2051, shadow: false, reads, claim: { by: "b", name: "总调度乙", at: 2 } },
      { ...base, id: 11, why: "wait_cycle", at: 1, seq: 2040, shadow: false, reads: reads.slice(0, 2) },
      { ...base, id: 10, why: "hop", at: 1, seq: 2011, hop: 5, shadow: true },
    ],
  });
  assert.deepEqual(v.escalations[0], { id: 12, title: "升级 · 乒乓", sub: "#2051 接力第 1 层 · 线程 t9a1", at: 1, rcpts: "收件人: 总调度甲 已读 · 总调度乙 已读 · 总调度丙 未读", claim: "总调度乙 接手", claimed: true });
  assert.deepEqual([v.escalations[1]!.claim, v.escalations[1]!.claimed], ["待接手", false]);
  assert.deepEqual(v.escalations[2], { id: 10, title: "升级 · 接力超深 (影子期, 只记不拦)", sub: "#2011 接力第 5 层 · 线程 t9a1", at: 1 });
});
