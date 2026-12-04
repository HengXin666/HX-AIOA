import assert from "node:assert/strict";
import { test } from "node:test";
import { PATH_MESSAGES, type Envelope, type SourceRef } from "@hx-aioa/protocol";
import { EVENT_ROUTES } from "../src/api-events";
import { botIdentity, hopAfter, hopOf, implicitMentionsAllowed, isBotSource } from "../src/bots";
import type { Principal } from "../src/core";
import { call, chatCore } from "./chat-core";

// #330: 机器人身份, 接力深度, 隐式 @ 的规则只在 bots.ts 一处; 外接机器人, 群 Agent, 交互 Agent 同一套
const G = "g1";
const SRC = "s_agent";
const HUMAN: SourceRef = { id: "user:u1", name: "主人", type: "user" };
const CTX_BOT: SourceRef = { id: "ctx:ctx_a", name: "甲", type: "ctx" };
const AGENT: SourceRef = { id: SRC, name: "整理员", type: "agent" };
const HOOK: SourceRef = { id: "s_hook", name: "CI", type: "webhook" };
const ev = (source: SourceRef, hop?: number) => ({ id: "x", seq: 1, ts: 1, kind: "event", source, channel: G, priority: "happening", data: { title: "x" }, ...(hop ? { hop } : {}) }) as Envelope;

test("isBotSource / botIdentity: 外接机器人与 Agent 是机器人, 人与 webhook 不是", () => {
  assert.deepEqual([HUMAN, CTX_BOT, AGENT, HOOK].map(isBotSource), [false, true, true, false]);
  assert.deepEqual(botIdentity(ev(CTX_BOT)), { kind: "ctx", id: "ctx:ctx_a" });
  assert.deepEqual(botIdentity(ev(AGENT)), { kind: "agent", id: SRC });
  assert.equal(botIdentity(ev(HUMAN)), null);
});

test("hopOf / hopAfter: 人与 webhook 算 0, 机器人取记下的深度 (老消息没有算 1), 下一跳 = 最深的原因 + 1", () => {
  assert.deepEqual([ev(HUMAN), ev(HOOK), ev(CTX_BOT), ev(AGENT, 3), null].map(hopOf), [0, 0, 1, 3, 0]);
  assert.equal(hopAfter(ev(HUMAN), ev(AGENT, 3), undefined), 4);
  assert.equal(hopAfter(), 1);
});

test("implicitMentionsAllowed: 人的引用即 @, 机器人的引用不自动 @", () => {
  assert.equal(implicitMentionsAllowed(HUMAN), true);
  assert.equal(implicitMentionsAllowed(CTX_BOT), false);
  assert.equal(implicitMentionsAllowed(AGENT), false);
});

test("群 Agent 经 POST /messages 发的消息带 hop: 回机器人的消息时接着算, 否则 1", async () => {
  const t = chatCore();
  Object.assign(t.core, { registry: { source: (id: string) => (id === SRC ? { ...AGENT, channel: G } : null) } });
  // 夹具的管线没有规则配置, 直接给路由
  const ingest = t.core.pipeline.fromInput.bind(t.core.pipeline);
  t.core.pipeline.fromInput = (input, origin, route) => ingest(input, origin, route ?? { action: "push", channels: ["ws"], reason: "测试" });
  const who = { owner: false, key: { id: "k1", name: "整理员", sourceId: SRC, scopes: ["messages:send", "events:read"], channels: [G] } } as unknown as Principal;
  const put = (source: SourceRef, hop?: number) => t.store.put({ ...ev(source, hop), id: `m${t.store.head() + 1}`, seq: 0 }).seq;
  const bot = put(CTX_BOT, 3);
  const human = put(HUMAN);
  const post = async (body: Record<string, unknown>) => {
    const r = await call(t.core, EVENT_ROUTES, who, "POST", PATH_MESSAGES, { channel: G, text: "收到", ...body });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return (t.store.get(r.body.id as string) as Envelope & { hop?: number }).hop;
  };
  assert.deepEqual([await post({ reply: bot }), await post({ reply: human }), await post({})], [4, 1, 1]);
});
