import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CORE_SKILL_VERSION,
  HEADER_SKILL,
  PATH_AGENT_GUIDE_ACK,
  PATH_CHAT_AGENT,
  PATH_MESSAGES,
  joinedNow,
  type ChatAgent,
  type EventInput,
  type SourceRef,
} from "@hx-aioa/protocol";
import { pendingOf } from "../src/agent-cursor";
import { LEGACY_GUIDE_ROUTES, refreshGuides } from "../src/agent-guide-legacy";
import { agentJoined } from "../src/agent-joined";
import { guideFor, stampGuide } from "../src/agent-sync";
import { CHAT_ROUTES } from "../src/api-chats";
import { EVENT_ROUTES } from "../src/api-events";
import type { Core, Principal } from "../src/core";
import { BASE, OWNER_UID, call, chatCore, said as humanSaid } from "./chat-core";

// 报到 (#585): 完整接入第一个带 skill 的成功请求, 仅推送第一次成功推消息, 旧 Agent 的 guide --ack; 三处都走 agent-checkin
const CH = "c_demo";
const SKILL = `setup=1,hx-aioa@${CORE_SKILL_VERSION}`;

function setup(agents: Partial<ChatAgent>[]) {
  const t = chatCore();
  t.chats.replaceChat({ channel: CH, title: "福利羊毛", updated: 1, agents: agents.map((a, i) => ({ keyId: `k${i + 1}`, sourceId: `s${i + 1}`, name: `agent${i + 1}`, reads: [CH], created: 1000, ...a })) });
  const notes: { input: EventInput; source: SourceRef }[] = [];
  const ingest = t.core.pipeline.fromInput.bind(t.core.pipeline);
  t.core.pipeline.fromInput = (input, origin, route) => {
    notes.push({ input, source: origin.source });
    return ingest(input, origin, route ?? { action: "push", channels: ["ws"], reason: "测试" });
  };
  Object.assign(t.core, { registry: { key: () => null, source: () => null, saveKey() {}, saveSource() {} }, ctx: { store: { live: () => [] } } } as unknown as Core);
  const who = (i = 0): Principal => ({ owner: false, key: { id: `k${i + 1}`, name: `agent${i + 1}`, scopes: ["messages:send", "events:read"], channels: [CH] } }) as unknown as Principal;
  const me = (i = 0) => t.chats.chat(CH)!.agents![i]!;
  const said = (text: string) => notes.filter((n) => JSON.stringify(n.input).includes(text));
  return { ...t, notes, said, who, me, talks: (text: string) => said(text).length };
}

function req(headers: Record<string, string> = {}): Request {
  return new Request(`${BASE}${PATH_MESSAGES}`, { headers });
}

test("完整接入: 装 skill 的 update 请求不带这个头不算; 第一个成功请求报到一次, 之后不再写", async () => {
  const t = setup([{ pending: true, setup: 1 }]);
  const socket = t.connect({ role: "client", uid: "u_owner" });
  const url = new URL(`${BASE}${PATH_MESSAGES}`);
  await stampGuide(t.core, req(), url, t.who(), new Response("{}"));
  assert.equal(t.me().joined, undefined, "update=1 的装 skill 请求不算报到");
  await stampGuide(t.core, req({ [HEADER_SKILL]: SKILL }), url, t.who(), new Response("{}", { status: 200 }));
  const joined = t.me().joined;
  assert.ok(joined && joinedNow(t.me()), "成功后记下 joined");
  assert.equal(t.me().pending, false);
  assert.equal(t.me().client, "接口");
  assert.equal(t.talks("已接入"), 1);
  const [joinedMsg] = t.said("已接入");
  assert.equal(joinedMsg!.source.id, "s1", "以 Agent 自己的来源发");
  assert.equal(joinedMsg!.source.name, "agent1");
  assert.equal(socket.frames.filter((f) => f.t === "agent_joined").length, 1);
  await stampGuide(t.core, req({ [HEADER_SKILL]: SKILL }), url, t.who(), new Response("{}", { status: 200 }));
  assert.equal(t.me().joined, joined, "已接入后不再重写");
  assert.equal(t.talks("已接入"), 1, "不再重复说已接入");
});

test("完整接入: 409 过期不算报到; 仅推送带 skill 头也不算", async () => {
  const full = setup([{ pending: true, setup: 1 }]);
  const url = new URL(`${BASE}${PATH_MESSAGES}`);
  await stampGuide(full.core, req({ [HEADER_SKILL]: SKILL }), url, full.who(), new Response("{}", { status: 409 }));
  assert.equal(full.me().joined, undefined);
  assert.equal(full.me().pending, true);
  const push = setup([{ mode: "push", pending: true, setup: 1 }]);
  await stampGuide(push.core, req({ [HEADER_SKILL]: SKILL }), url, push.who(), new Response("{}", { status: 200 }));
  assert.equal(push.me().joined, undefined, "仅推送只认推送");
});

test("仅推送: 第一次成功推消息就报到, 之后不再写", async () => {
  const t = setup([{ mode: "push", pending: true, setup: 1 }]);
  const first = await call(t.core, EVENT_ROUTES, t.who(), "POST", PATH_MESSAGES, { channel: CH, text: "第一条" });
  assert.equal(first.status, 200);
  const joined = t.me().joined;
  assert.ok(joined && joinedNow(t.me()));
  assert.equal(t.me().pending, false);
  const again = await call(t.core, EVENT_ROUTES, t.who(), "POST", PATH_MESSAGES, { channel: CH, text: "第二条" });
  assert.equal(again.status, 200);
  assert.equal(t.me().joined, joined);
  assert.equal(t.talks("已接入"), 1);
  const [joinedMsg] = t.said("已接入");
  assert.equal(joinedMsg!.source.id, "s1");
  assert.equal(joinedMsg!.source.name, "agent1");
});

test("已接入由 Agent 自己的来源发出, 不进它的待处理", async () => {
  const t = chatCore();
  t.chats.replaceChat({ channel: CH, title: "福利羊毛", updated: 1, agents: [{ keyId: "k1", sourceId: "s1", name: "agent1", reads: [CH], created: 1000, handled: 0 }] });
  await agentJoined(t.core, CH, OWNER_UID, "k1", { id: "s1", name: "agent1", type: "agent" });
  humanSaid(t.core.store, CH, "你好");
  const pending = pendingOf(t.core, CH, { handled: 0, handledSet: [] });
  assert.deepEqual(pending.map((ev) => ev.source.id), ["user:张三"], "只收人的消息, 已接入不算");
});

test("重新接入: 旧 joined 保留但不等于已接入, 新密钥报到后不再重复说已接入", async () => {
  const t = setup([{ joined: 1000, rotated: 2000, pending: true, setup: 1 }]);
  assert.equal(joinedNow(t.me()), false);
  const url = new URL(`${BASE}${PATH_MESSAGES}`);
  await stampGuide(t.core, req({ [HEADER_SKILL]: SKILL }), url, t.who(), new Response("{}", { status: 200 }));
  assert.ok(t.me().joined! > 2000 && joinedNow(t.me()));
  assert.equal(t.me().pending, false);
  assert.equal(t.talks("已接入"), 0, "旧 joined 在, 不再发已接入");
});

test("旧 Agent 的专属指令更新: 标 pending, 群里说一次并发 guide 帧; ack 后记版本与 joined; 装了 skill 的不走这条", async () => {
  const t = setup([{ joined: 5000, setup: 1 }, { joined: 5000, setup: 1, skills: { setup: 1, skills: {} } }]);
  const socket = t.connect({ role: "chat", keyId: "k1", reads: [CH] });
  const version = guideFor(t.core, BASE, CH, t.me()).version;
  await refreshGuides(t.core, BASE);
  assert.equal(t.me().pending, true);
  assert.equal(t.me().notified, version);
  assert.ok(!t.me(1).pending, "装了 skill 不用专属指令");
  assert.equal(t.talks("专属指令已更新"), 1);
  assert.deepEqual(socket.frames.filter((f) => f.t === "guide"), [{ t: "guide", channel: CH, version }]);

  const ack = await call(t.core, LEGACY_GUIDE_ROUTES, t.who(), "POST", PATH_AGENT_GUIDE_ACK, { version });
  assert.equal(ack.status, 200);
  assert.equal(t.me().version, version);
  assert.equal(t.me().notified, version);
  assert.equal(t.me().pending, false);
  assert.ok(t.me().joined! > 5000 && joinedNow(t.me()));
  assert.equal(t.talks("已更新到专属指令"), 1);
});

test("PATCH 旧客户端带的 task / interval / mode / product 收下但不改, 不报 400", async () => {
  const t = setup([{ mode: "push", pending: false, setup: 1 }]);
  const path = PATH_CHAT_AGENT.replace("{channel}", CH).replace("{keyId}", "k1");
  const r = await call(t.core, CHAT_ROUTES, { owner: true }, "PATCH", path, { name: "新名字", task: "改任务", interval: 60, mode: "full", product: "hark" });
  assert.equal(r.status, 200);
  assert.equal(t.me().name, "新名字");
  assert.equal(t.me().mode, "push", "接法只在新建时定");
  assert.equal(t.me().task, undefined);
  assert.equal(t.me().product, undefined);
});
