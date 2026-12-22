import assert from "node:assert/strict";
import { test } from "node:test";
import { CLOUD_AGENT_PLUGIN, CONNECT_PART_VARS, PATH_CHAT_AGENTS, SETUP_TASK_FILL, checkPrompt, connectPollBody, promptDef, templateTask, templateValues, templatesFor, templatesOf, type ChatAgent, type PromptId } from "@hx-aioa/protocol";
import { setupFor } from "../src/agent-prompt";
import { CHAT_ROUTES } from "../src/api-chats";
import { ChatStore } from "../src/chat-store";
import type { Core } from "../src/core";
import { targetArg } from "../src/ctx/access";
import { promptOf } from "../src/ctx/grants-api";
import { DEFAULT_BOOK, type PromptBook } from "../src/prompts/book";
import { checkLogin } from "../src/prompts/guard";
import { PROMPT_DEFAULTS } from "../src/prompts/defaults";
import { call, ownerWho } from "./chat-core";
import { memSql } from "./sql";

// 接入语骨架与网关直送 (#693): 五份接入语一套骨架, 装命令行与登录只写一次, 任务原话原样嵌入; 定时巡群与仅推送也能选账号直送
const BASE = "https://aioa.example.com";
const TASK = "看 linux.do 最新帖子\n挑出福利, 跳过广告";
const TARGET = { gateway: "gw1", agentId: "a1", accountId: "acc1" };
const SKELETON: PromptId[] = ["setup-new", "setup-again", "push-setup-new", "push-setup-again", "ctx-grant"];
const INSTALL_LINE = "装命令行 hxaioa";
const count = (s: string, x: string) => s.split(x).length - 1;

test("targetArg: 能不能直送照协议接法表, 本地 Agent 400; 定时巡群与仅推送放开; 形状不对 400", () => {
  const fail = (f: () => unknown) => assert.throws(f, (e: { status: number }) => e.status === 400);
  assert.equal(targetArg("local", undefined), undefined);
  assert.equal(targetArg("cloud-poll", null), undefined);
  fail(() => targetArg("local", TARGET));
  assert.deepEqual(targetArg("cloud-user", TARGET), TARGET);
  assert.deepEqual(targetArg("cloud-poll", TARGET), TARGET);
  assert.deepEqual(targetArg("cloud-poll", { ...TARGET, accountId: undefined }, "push"), { gateway: "gw1", agentId: "a1" });
  fail(() => targetArg("cloud-poll", { gateway: "gw1" }));
  fail(() => targetArg("cloud-user", "gw1/a1"));
});

test("五份接入语的默认正文是同一个骨架, 只用五段", () => {
  const texts = SKELETON.map((id) => PROMPT_DEFAULTS[id]);
  assert.equal(new Set(texts).size, 1);
  for (const v of CONNECT_PART_VARS) assert.ok(texts[0]!.includes(`{{${v}}}`), v);
});

test("拼出来的接入语: 装命令行只一处, 没有要主人手改的占位, 任务原话原样嵌入", () => {
  const all = [
    setupFor(BASE, { title: "福利羊毛", channel: "c1", setup: 1, key: "hxk_1", task: TASK }),
    setupFor(BASE, { title: "福利羊毛", channel: "c1", setup: 2, task: TASK }),
    setupFor(BASE, { title: "福利羊毛", channel: "c1", setup: 1, key: "hxk_1", task: TASK, mode: "push", view: "feed" }),
    setupFor(BASE, { title: "福利羊毛", channel: "c1", setup: 2, mode: "push" }),
    promptOf({ base: BASE, name: "小助手", token: "hxc_t", perms: ["read", "listen", "send"], scope: "群 \"后端\"", kind: "local", task: TASK }),
  ];
  for (const s of all) {
    assert.equal(count(s, INSTALL_LINE), 1, s);
    assert.ok(!s.includes(SETUP_TASK_FILL) && !s.includes("====="), "没有占位与分隔线");
    assert.ok(!/\n{3,}/.test(s), "空段不留多余空行");
  }
  const [fresh, again, push, pushAgain, ctx] = all;
  assert.ok(fresh!.includes(`「${TASK}」`) && fresh!.includes(`每轮任务: ${TASK}`), "任务段与定时内容都是原话");
  assert.match(fresh!, /hxaioa login https:\/\/aioa\.example\.com hxk_1/);
  assert.ok(!again!.includes("hxaioa login"), "重新设置不登录");
  assert.ok(again!.includes(`每轮任务: ${TASK}`), "存过的任务重新设置时带上");
  assert.match(push!, /仅推送 \(说明见/);
  assert.match(push!, /references\/feed\.md/);
  assert.match(pushAgain!, /每轮任务: 原来定时任务里写的任务, 原样保留/);
  assert.match(ctx!, /hxaioa ctx login https:\/\/aioa\.example\.com hxc_t/);
  assert.ok(ctx!.includes(`「${TASK}」`));
  const plain = promptOf({ base: BASE, name: "小助手", token: "hxc_t", perms: ["read"], scope: "群", kind: "local" });
  assert.ok(!plain.includes("我要你做的事"), "没写任务不出任务段");
});

test("主人改过的旧正文照旧生效: 旧变量都还在, 不算失效", () => {
  const old = "帮我接入 {{title}}\n\n========== {{mark}} ==========\n{{#if task}}{{task}}{{/if}}{{#if !task}}<{{fill}}>{{/if}}\n\n1. {{install}}\n2. hxaioa login {{base}} {{key}}";
  assert.equal(checkPrompt(old, promptDef("setup-new")!), null);
  const book: PromptBook = { text: (id) => (id === "setup-new" ? old : DEFAULT_BOOK.text(id)) };
  const s = setupFor(BASE, { title: "福利羊毛", channel: "c1", setup: 1, key: "hxk_1", task: "看帖" }, book);
  assert.match(s, /要你做的事/);
  assert.match(s, /看帖/);
  assert.match(s, /hxaioa login https:\/\/aioa\.example\.com hxk_1/);
});

type Sent = { uid: string; gateway: string; agentId: string; accountId?: string; title: string; text: string };
function gatewayCore(fail = false) {
  const chats = new ChatStore(memSql());
  const sent: Sent[] = [];
  let n = 0;
  const registry = { createSource: (s: object) => ({ ...s, id: `s${++n}` }), addKey: () => ({ info: { id: `k${++n}` }, key: `hxk_secret${n}` }), saveSource() {}, deleteKey() {}, deleteSource() {}, source: () => null, key: () => null };
  const send = { plugin: CLOUD_AGENT_PLUGIN, run: async (x: Sent) => (fail ? Promise.reject(new Error("403")) : (sent.push(x), { accountId: x.accountId, projectId: "p1" })) };
  const svc = { list: async () => [{ id: "gw1" }], workspace: async () => ({ agents: [{ id: "a1", accountId: "acc1" }] }) };
  const core = {
    chats,
    prompts: DEFAULT_BOOK,
    rooms: { members: () => [] },
    users: { ownerId: () => "owner" },
    pipeline: { fromInput: async () => undefined },
    sockets: { toAllClients() {}, toV1Clients() {}, toEach() {}, chatSockets: () => [], toUser() {} },
    registry,
    ctx: { store: { live: () => [] } },
    plugins: { get: () => null },
    l2a: { aspects: (p: string) => (p === "agent.session.send" ? [send] : []), on: () => true, get: () => ({ of: () => svc }) },
  } as unknown as Core;
  const create = (body: Record<string, unknown>) => call(core, CHAT_ROUTES, ownerWho, "POST", PATH_CHAT_AGENTS.replace("{channel}", "c_demo"), { reads: ["c_demo"], task: "看帖", ...body });
  const agents = () => chats.chat("c_demo")?.agents ?? [];
  return { create, sent, agents };
}

test("定时巡群选了账号: 整段接入语 (含密钥与任务) 直送到新对话, 记下对话与送达时间", async () => {
  const t = gatewayCore();
  const r = await t.create({ name: "早报", target: TARGET });
  assert.equal(r.status, 200);
  assert.equal(r.body.delivered, true);
  assert.equal(t.sent.length, 1);
  const s = t.sent[0]!;
  assert.equal(s.uid, "owner");
  assert.equal(s.accountId, "acc1");
  assert.match(s.title, /早报/);
  assert.ok(s.text.includes(String(r.body.key)), "直送的是带密钥的整段");
  assert.ok(s.text.includes("「看帖」") && s.text.includes("建一个定时任务"));
  const a = t.agents()[0] as ChatAgent;
  assert.deepEqual(a.target, { ...TARGET, projectId: "p1" });
  assert.ok(a.delivered);
});

test("仅推送选了账号也直送; 不选账号只给一句话, 不发", async () => {
  const t = gatewayCore();
  await t.create({ name: "推送", mode: "push", target: TARGET });
  assert.match(t.sent[0]!.text, /仅推送接法处理群/);
  const r = await t.create({ name: "复制" });
  assert.equal(r.body.delivered, undefined);
  assert.match(String(r.body.prompt), /^帮我按照 \S+\/agent-setup\/hxk_\w+ 严格操作$/);
  assert.equal(t.sent.length, 1, "不选账号不发");
});

test("网关没送到: 502, 刚建的定时巡群删掉不留半条", async () => {
  const t = gatewayCore(true);
  await assert.rejects(t.create({ name: "早报", target: TARGET }), (e: { status: number; message: string }) => e.status === 502 && e.message.startsWith("网关没送到"));
  assert.equal(t.agents().length, 0);
});

test("登录保证: 覆盖去掉登录行或密钥就拒, 旧写法带着登录行照样认", () => {
  const guarded: PromptId[] = ["setup-new", "push-setup-new", "ctx-grant", "ctx-connect-claude", "cloud-user", "connect-parts"];
  for (const id of guarded) assert.equal(checkLogin(DEFAULT_BOOK, id, PROMPT_DEFAULTS[id]), null, id);
  const noSetup = PROMPT_DEFAULTS["setup-new"].replace("{{setupPart}}", "");
  assert.equal(checkPrompt(noSetup, promptDef("setup-new")!), null, "变量层面放行");
  assert.match(String(checkLogin(DEFAULT_BOOK, "setup-new", noSetup)), /hxaioa login .*\{\{key\}\}/);
  assert.match(String(checkLogin(DEFAULT_BOOK, "ctx-grant", PROMPT_DEFAULTS["ctx-grant"].replace("{{setupPart}}", ""))), /hxaioa ctx login .*\{\{token\}\}/);
  const parts = PROMPT_DEFAULTS["connect-parts"].replace("- 登录: hxaioa login {{base}} {{key}}", "- 登录: hxaioa login {{base}}");
  assert.notEqual(parts, PROMPT_DEFAULTS["connect-parts"]);
  assert.match(String(checkLogin(DEFAULT_BOOK, "connect-parts", parts)), /接入语: 新接入/);
  const old = "{{title}}\n\n## {{mark}}\n{{fill}}\n\n- 装: {{install}}\n- 登录: hxaioa login {{base}} {{key}}\n- skill: hxaioa skill install --setup {{setup}}";
  assert.equal(checkPrompt(old, promptDef("setup-new")!), null);
  assert.equal(checkLogin(DEFAULT_BOOK, "setup-new", old), null);
  assert.equal(checkLogin(DEFAULT_BOOK, "setup-again", noSetup), null, "重新设置不换密钥, 不查");
});

test("选了任务模板 (#705) 再直送: 每个定时巡群模板的任务原话进整段接入语, 干活方式按模板 (到货提醒, 依赖更新是仅推送)", async () => {
  const t = gatewayCore();
  const list = templatesFor(templatesOf(undefined), "cloud-poll");
  for (const tp of list) {
    const body = connectPollBody("c_demo", tp.name, templateTask(tp, "cloud-poll", "demo 群"), "hark", templateValues(tp, "cloud-poll"), TARGET);
    const r = await t.create(body);
    assert.equal(r.status, 200, tp.name);
    assert.equal(r.body.delivered, true, `${tp.name} 直送了`);
    const s = t.sent.at(-1)!;
    assert.ok(s.text.includes(body.task), `${tp.name} 的任务原样进接入语`);
    assert.ok(!s.text.includes("{群名}"), `${tp.name} 接入语里没有要手改的占位`);
    assert.ok(s.text.includes(`节奏: ${tp.cadence}。`), `${tp.name} 的节奏随任务原话进接入语 (skill 的 schedule.md: 主人指定了定时照做)`);
    assert.equal(/仅推送接法处理群/.test(s.text), body.mode === "push", `${tp.name} 的接法是 ${body.mode}`);
  }
  assert.deepEqual(t.agents().map((a) => [a.name, a.mode ?? "full"]), list.map((tp) => [tp.name, tp.routes.find((r) => r.startsWith("cloud-p")) === "cloud-push" ? "push" : "full"]));
});

test("网页指引 (agent-setup 页) 带知识库与引用规矩, 与桥接接入说明同口径; 不能读群的不带 (#972)", () => {
  const KB = DEFAULT_BOOK.text("agent-kb-guide" as PromptId);
  const cloud = promptOf({ base: BASE, name: "统一agent开发", token: "hxc_t", perms: ["read"], scope: "群 \"产研\"", kind: "cloud-user", product: "hark" });
  const local = promptOf({ base: BASE, name: "小助手", token: "hxc_t", perms: ["read", "listen", "send"], scope: "群", kind: "local" });
  for (const p of [cloud, local]) {
    assert.ok(p.trimEnd().endsWith(KB.trim()), "规矩接在末尾, 正文就是提示词 agent-kb-guide");
    assert.match(p, /hxaioa ctx kb "<问句>"/);
    assert.match(p, /\[kb:topic:7049\]/, "教怎么写引用");
    assert.match(p, /另有 N 条引用不可见", 不带内容/, "越权引用不带内容");
    assert.equal(p.split("知识库与引用 (#953)").length, 2, "只出现一次");
  }
  const noRead = promptOf({ base: BASE, name: "小助手", token: "hxc_t", perms: ["send"], scope: "群", kind: "local" });
  assert.ok(!noRead.includes("hxaioa ctx kb"), "没有 read 查不了知识库, 不教");
  const book: PromptBook = { text: (id) => (id === "agent-kb-guide" ? "改过的规矩" : DEFAULT_BOOK.text(id)) };
  assert.ok(promptOf({ base: BASE, name: "小助手", token: "hxc_t", perms: ["read"], scope: "群", kind: "local" }, book).endsWith("改过的规矩"), "主人在提示词页改的正文生效");
});
