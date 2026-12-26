import assert from "node:assert/strict";
import { test } from "node:test";
import { PATH_MESSAGES, textMentions, type Envelope, type SourceRef } from "@hx-aioa/protocol";
import { EVENT_ROUTES } from "../src/api-events";
import { botTextMentions } from "../src/bot-mentions";
import { editMessage } from "../src/edit";
import type { Principal } from "../src/core";
import { call, chatCore, user } from "./chat-core";

// #1781: Agent 正文手写 "@名字" 要真 @ 到人; 名字后紧跟正文时补空格, 各端不再把整行画成一个 @
const HX = { id: "u_hx", name: "Heng_Xin" };
const ZS = { id: "u_zs", name: "张三" };
const HARK2 = { id: "u_h2", name: "Hark 2" };
const PEOPLE = [HX, ZS, HARK2, { id: "u_h", name: "Hark" }];

test("textMentions: 名字后紧跟中文正文, 补空格并认出人", () => {
  assert.deepEqual(textMentions("@Heng_Xin做完了, 已合入", PEOPLE), { text: "@Heng_Xin 做完了, 已合入", ids: ["u_hx"] });
  assert.deepEqual(textMentions("@Heng_Xin 收到", PEOPLE), { text: "@Heng_Xin 收到", ids: ["u_hx"] });
});

test("textMentions: 名字后紧跟标点不补空格, 两端按同一套标点断开只亮名字", () => {
  assert.deepEqual(textMentions("@张三，@Heng_Xin：好了", PEOPLE), { text: "@张三，@Heng_Xin：好了", ids: ["u_zs", "u_hx"] });
  assert.deepEqual(textMentions("@Heng_Xin, @张三、看下!", PEOPLE), { text: "@Heng_Xin, @张三、看下!", ids: ["u_hx", "u_zs"] });
});

test("textMentions: 全角 ＠ 认出后写回成 @, 两端才高亮", () => {
  assert.deepEqual(textMentions("＠Heng_Xin验收", PEOPLE), { text: "@Heng_Xin 验收", ids: ["u_hx"] });
  assert.deepEqual(textMentions("＠李四 你好", PEOPLE), { text: "＠李四 你好", ids: [] });
});

test("textMentions: 上下文里的同名序号 #2 算名字的一部分, 后面紧跟中文照样补空格", () => {
  assert.deepEqual(textMentions("@Heng_Xin#2验收", PEOPLE), { text: "@Heng_Xin#2 验收", ids: ["u_hx"] });
  assert.deepEqual(textMentions("“@Heng_Xin#2”", PEOPLE), { text: "“@Heng_Xin#2”", ids: ["u_hx"] });
  assert.deepEqual(textMentions("@Heng_Xin#2 好了", PEOPLE), { text: "@Heng_Xin#2 好了", ids: ["u_hx"] });
  assert.deepEqual(textMentions("@Heng_Xin #1781 修好了", PEOPLE), { text: "@Heng_Xin #1781 修好了", ids: ["u_hx"] });
});

test("textMentions: 长名先比, 含空格的名字整段认; 英文名不吃更长的词", () => {
  assert.deepEqual(textMentions("@Hark 2 看下", PEOPLE).ids, ["u_h2"]);
  assert.deepEqual(textMentions("@Harkness 看下", PEOPLE).ids, []);
  assert.deepEqual(textMentions("＠heng_xin 大小写不敏感", PEOPLE).ids, ["u_hx"]);
});

test("textMentions: 邮箱, 代码, 不认识的名字都不动", () => {
  for (const s of ["mail a@Heng_Xin.com", "`@Heng_Xin`", "```\n@Heng_Xin\n```", "@李四 你好"]) assert.deepEqual(textMentions(s, PEOPLE), { text: s, ids: [] });
});

const G = "g1";
const SRC = "s_agent";
const AGENT: SourceRef = { id: SRC, name: "前端开发-小艾", type: "agent" };
const ev = (source: SourceRef, text: string): Envelope => ({ id: "x", seq: 0, ts: 1, kind: "event", source, channel: G, priority: "happening", data: { title: text.split("\n")[0]!, ...(text.includes("\n") ? { summary: text } : {}) } }) as Envelope;

function fixture() {
  const t = chatCore(["u_hx"]);
  t.people.set("u_hx", user("u_hx", "Heng_Xin"));
  t.rooms.add(G, "u_hx", "member");
  return t;
}

test("botTextMentions: 机器人发的才认, 只认本群的人; 人发的与 HTML 卡片原样", async () => {
  const { core } = fixture();
  const out = await botTextMentions(core, ev(AGENT, "@Heng_Xin做完了\nPR 已合入"));
  assert.deepEqual(out.mentions, ["u_hx"]);
  assert.equal(out.data.title, "@Heng_Xin 做完了");
  assert.equal(out.data.summary, "@Heng_Xin 做完了\nPR 已合入");
  const human = ev({ id: "user:u1", name: "主人", type: "user" }, "@Heng_Xin做完了");
  assert.equal(await botTextMentions(core, human), human);
  assert.equal((await botTextMentions(core, ev(AGENT, "@外人 你好"))).mentions, undefined);
  const html = { ...ev(AGENT, "@Heng_Xin做完了"), data: { title: "@Heng_Xin做完了", html: "<p>x</p>" } } as Envelope;
  assert.equal(await botTextMentions(core, html), html);
});

test("群 Agent 经 POST /messages 发 \"@Heng_Xin做完了\": 落库带 mentions, 正文补空格", async () => {
  const t = fixture();
  t.core.pipeline.core = () => t.core;
  Object.assign(t.core, { registry: { source: (id: string) => (id === SRC ? { ...AGENT, channel: G } : null) } });
  const ingest = t.core.pipeline.fromInput.bind(t.core.pipeline);
  t.core.pipeline.fromInput = (input, origin, route) => ingest(input, origin, route ?? { action: "push", channels: ["ws"], reason: "测试" });
  const who = { owner: false, key: { id: "k1", name: "小艾", sourceId: SRC, scopes: ["messages:send", "events:read"], channels: [G] } } as unknown as Principal;
  const r = await call(t.core, EVENT_ROUTES, who, "POST", PATH_MESSAGES, { channel: G, text: "@Heng_Xin做完了" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const saved = t.store.get(r.body.id as string)!;
  assert.deepEqual(saved.mentions, ["u_hx"]);
  assert.equal(saved.kind === "event" && saved.data.title, "@Heng_Xin 做完了");
});

test("botTextMentions: 回合卡 card.parts 的正文段同样补空格并认人, 别的段不动", async () => {
  const { core } = fixture();
  const card = { state: "done", parts: [{ type: "markdown", text: "@Heng_Xin做完了" }, { type: "note", tone: "info", text: "@Heng_Xin做完了" }], segs: [{ id: "s1", role: "assistant", parts: [{ type: "markdown", text: "＠Heng_Xin#2看下" }] }] };
  const out = await botTextMentions(core, { ...ev(AGENT, "@Heng_Xin做完了"), data: { title: "@Heng_Xin做完了", card } } as Envelope);
  assert.deepEqual(out.mentions, ["u_hx"]);
  const c = out.kind === "event" ? out.data.card! : null;
  assert.deepEqual(c?.parts.map((p) => ("text" in p ? p.text : "")), ["@Heng_Xin 做完了", "@Heng_Xin做完了"]);
  assert.equal(c?.segs?.[0]?.parts[0]?.type === "markdown" && c.segs[0].parts[0].text, "@Heng_Xin#2 看下");
});

test("Agent 改消息改出 \"@Heng_Xin做完了\": 补空格并记进 mentions", async () => {
  const { core, store } = fixture();
  const sent = store.put({ ...ev(AGENT, "旧正文"), id: "m1" } as Envelope);
  const who = { owner: false, key: { id: "k1", name: "小艾", sourceId: SRC, scopes: ["messages:send", "events:read"], channels: [G] } } as unknown as Principal;
  Object.assign(core, { registry: { source: (id: string) => (id === SRC ? { ...AGENT, channel: G } : null) } });
  const out = await editMessage(core, who, sent.seq, { text: "@Heng_Xin做完了" });
  assert.deepEqual(out.mentions, ["u_hx"]);
  assert.equal(out.kind === "event" && out.data.title, "@Heng_Xin 做完了");
});
