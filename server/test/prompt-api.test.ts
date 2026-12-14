import assert from "node:assert/strict";
import { test } from "node:test";
import { PATH_CLIENT_PROMPTS, PATH_PROBE_PROMPTS, PATH_PROMPT_ASSEMBLED, PATH_PROMPTS, SETUP_TASK_MARK, type AssembledPrompt, type ClientPrompts, type ChatMeta, type ProbePrompts, type PromptItem, type PromptList } from "@hx-aioa/protocol";
import { guideFor } from "../src/agent-sync";
import { PluginStore } from "../src/plugins/store";
import { handleHttp } from "../src/api";
import { ChatStore } from "../src/chat-store";
import type { Core, Principal } from "../src/core";
import { PROMPT_DEFAULTS } from "../src/prompts/defaults";
import { PromptStore } from "../src/prompts/store";
import { memberWho, OWNER_UID } from "./chat-core";
import { memSql } from "./sql";

const BASE = "https://hub.test";
const ID = "ctx-grant";

function hub(m = new Map<string, unknown>()) {
  const prompts = new PromptStore({ get: async <T>(k: string) => m.get(k) as T | undefined, put: async (k: string, v: unknown) => void m.set(k, v) } as never);
  const frames: unknown[] = [];
  const core = {
    prompts,
    chats: new ChatStore(memSql()),
    plugins: new PluginStore(memSql()),
    l2a: { routes: () => [], grants: () => false },
    registry: { allow: () => true },
    sockets: { toV1Clients: (f: unknown) => void frames.push(f) },
    users: { ownerId: () => OWNER_UID },
  } as unknown as Core;
  const call = async (who: Principal, method: string, path: string, body?: unknown) => {
    const res = await handleHttp(core, new Request(BASE + path, { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }), who);
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  return { core, frames, call };
}

const OWNER: Principal = { owner: true };
const KEY: Principal = { owner: false, key: { id: "k1", scopes: ["messages:send", "messages:read"], channels: ["c1"] } as never };

// #313 定: 只有主账号改提示词, 管理员也不行
const ADMIN: Principal = (() => {
  const w = memberWho("u_ann");
  return { ...w, member: { ...w.member!, user: { ...w.member!.user, role: "admin" } } } as Principal;
})();

test("提示词接口只给主账号: 管理员, 子号与接入密钥一律 403", async () => {
  const { call } = hub();
  for (const who of [ADMIN, memberWho("u_bob"), KEY]) {
    assert.equal((await call(who, "GET", PATH_PROMPTS)).status, 403);
    assert.equal((await call(who, "PUT", `${PATH_PROMPTS}/${ID}`, { text: "x" })).status, 403);
    assert.equal((await call(who, "DELETE", `${PATH_PROMPTS}/${ID}`)).status, 403);
    assert.equal((await call(who, "GET", PATH_PROMPT_ASSEMBLED)).status, 403);
    assert.equal((await call(who, "GET", PATH_CLIENT_PROMPTS)).status, 403);
  }
});

test("提示词接口: 列表, 保存覆盖 (校验变量, 中文报错), 广播 prompts 帧, 恢复默认", async () => {
  const { call, frames, core } = hub();
  const list = (await call(OWNER, "GET", PATH_PROMPTS)).body.prompts as PromptItem[];
  assert.equal(list.length, Object.keys(PROMPT_DEFAULTS).length);
  assert.ok(list.every((i) => i.effective === i.default && !i.override));
  assert.equal((await call(OWNER, "PUT", `${PATH_PROMPTS}/nope`, { text: "x" })).status, 404);
  const bad = await call(OWNER, "PUT", `${PATH_PROMPTS}/setup-new`, { text: "登录 {{base}} {{oops}}" });
  assert.equal(bad.status, 400);
  assert.match(String(bad.body.error), /未知变量: \{\{oops\}\}/);
  assert.match(String((await call(OWNER, "PUT", `${PATH_PROMPTS}/ctx-connect-claude`, { text: "只写 {{install}}" })).body.error), /缺少必填变量: \{\{token\}\}/);
  assert.match(String((await call(OWNER, "PUT", `${PATH_PROMPTS}/${ID}`, { text: "令牌 {{token}}" })).body.error), /没有登录命令/);
  const ok = await call(OWNER, "PUT", `${PATH_PROMPTS}/${ID}`, { text: "登录: hxaioa ctx login {{base}} {{token}}" });
  assert.equal(ok.status, 200);
  assert.equal((ok.body.item as PromptItem).override?.by, OWNER_UID);
  assert.equal(core.prompts.text(ID), "登录: hxaioa ctx login {{base}} {{token}}");
  assert.deepEqual(frames.map((f) => (f as { t: string; item: PromptItem }).item.effective), ["登录: hxaioa ctx login {{base}} {{token}}"]);
  assert.equal((frames[0] as { t: string }).t, "prompts");
  const back = await call(OWNER, "DELETE", `${PATH_PROMPTS}/${ID}`);
  assert.equal((back.body.item as PromptItem).effective, PROMPT_DEFAULTS[ID]);
  assert.equal(frames.length, 2);
});

test("客户端文字: 默认任务按节给, issue 模板原样给, 覆盖后跟着变", async () => {
  const { call } = hub();
  const def = (await call(OWNER, "GET", PATH_CLIENT_PROMPTS)).body as unknown as ClientPrompts;
  assert.deepEqual(def.tasks.map((t) => t.label), ["回答提问", "整理待办", "定时汇总", "盯一个来源"]);
  assert.ok(def.tasks.every((t) => t.task && !t.task.includes("##")));
  assert.equal(def.issue, PROMPT_DEFAULTS["issue-session"]);
  assert.equal(def.marks.mark, SETUP_TASK_MARK);
  const text = "## answer 答疑\n回答我的问题。\n\n## todo 待办\n整理待办。\n\n## digest 汇总\n每天汇总。\n\n## watch 盯梢\n盯着来源。";
  assert.equal((await call(OWNER, "PUT", `${PATH_PROMPTS}/task-templates`, { text })).status, 200);
  assert.equal((await call(OWNER, "PUT", `${PATH_PROMPTS}/issue-session`, { text: "做 #{{number}}" })).status, 200);
  const now = (await call(OWNER, "GET", PATH_CLIENT_PROMPTS)).body as unknown as ClientPrompts;
  assert.deepEqual(now.tasks[0], { key: "answer", label: "答疑", task: "回答我的问题。" });
  assert.equal(now.issue, "做 #{{number}}");
  assert.equal((await call(OWNER, "PUT", `${PATH_PROMPTS}/task-templates`, { text: "## answer 答疑\n只有一节" })).status, 400);
});

test("探针文字: 带 probe:agent 的探针 key 按节取未代入的生效正文, 覆盖后跟着变; 别的 key 403, 探针组不收条件", async () => {
  const { call } = hub();
  const probe = (scopes: string[]): Principal => ({ owner: false, key: { id: "kp", scopes, channels: [] } as never });
  for (const who of [memberWho("u_bob"), KEY, probe(["probe"])]) assert.equal((await call(who, "GET", PATH_PROBE_PROMPTS)).status, 403);
  const agent = probe(["probe", "probe:agent"]);
  const def = await call(agent, "GET", PATH_PROBE_PROMPTS);
  assert.equal(def.status, 200);
  const p = def.body as unknown as ProbePrompts;
  assert.deepEqual(Object.keys(p), ["probe-orch", "probe-handoff", "probe-attachments"]);
  assert.equal(p["probe-attachments"]!.saved, '[附带的{{kind}} "{{name}}" 已存到: {{file}}]');
  assert.match(p["probe-handoff"]!.switch!, /\{\{from\}\}/);
  const text = PROMPT_DEFAULTS["probe-attachments"].replace("已存到", "放在");
  assert.equal((await call(OWNER, "PUT", `${PATH_PROMPTS}/probe-attachments`, { text })).status, 200);
  assert.equal(((await call(agent, "GET", PATH_PROBE_PROMPTS)).body as unknown as ProbePrompts)["probe-attachments"]!.saved, '[附带的{{kind}} "{{name}}" 放在: {{file}}]');
  const cond = await call(OWNER, "PUT", `${PATH_PROMPTS}/probe-attachments`, { text: text.replace("{{file}}]", "{{#if file}}{{file}}{{/if}}]") });
  assert.equal(cond.status, 400);
  assert.match(String(cond.body.error), /不能写 \{\{#if\}\} 条件/);
});

test("提示词接口: 失效的覆盖在列表里标出, 能按 id 清掉", async () => {
  const h = hub(new Map<string, unknown>([["prompt_overrides", { "setup-role-task": { text: "旧", at: 1, by: "u" } }]]));
  await h.core.prompts.load();
  const list = (await h.call(OWNER, "GET", PATH_PROMPTS)).body as unknown as PromptList;
  assert.deepEqual(list.stale.map((x) => x.id), ["setup-role-task"]);
  assert.equal((await h.call(OWNER, "DELETE", `${PATH_PROMPTS}/setup-role-task`)).status, 200);
  assert.deepEqual(((await h.call(OWNER, "GET", PATH_PROMPTS)).body as unknown as PromptList).stale, []);
  assert.equal((await h.call(OWNER, "DELETE", `${PATH_PROMPTS}/nope`)).status, 404);
});

const AGENT = { keyId: "k1", sourceId: "s1", name: "羊毛助手", reads: ["c1"], created: 1, setup: 2 };
const TODO_PROMPT = "你是 {{title}} 的待办整理员。";

test("拼好的全文: 示例群, 真实群 Agent, 示例群加已装插件, 各自标出用到的文档", async () => {
  const { core, call } = hub();
  core.chats.replaceChat({ channel: "c1", title: "福利羊毛", view: "feed", agents: [AGENT] } as unknown as ChatMeta);
  core.plugins.save({ id: "hengxin666.todo", name: "点子待办", version: "2.2.0" } as never, "点子待办", TODO_PROMPT, { task: "把新想法整理成待办。" });

  const sample = (await call(OWNER, "GET", PATH_PROMPT_ASSEMBLED)).body as unknown as AssembledPrompt;
  assert.equal(sample.sample, true);
  assert.match(sample.guide, /## 推送格式: 信息流/);
  assert.match(sample.setup, /帮我重新设置 HX-AIOA 群 "福利羊毛" 的接入/);
  assert.deepEqual(sample.parts.map((p) => p.id), ["guide", "feed-format", "setup-again"]);
  assert.deepEqual(sample.targets.map((t) => [t.channel, t.key, t.skill]), [["c1", "k1", true]]);
  assert.deepEqual(sample.plugins, [{ id: "hengxin666.todo", name: "点子待办" }]);

  const real = (await call(OWNER, "GET", `${PATH_PROMPT_ASSEMBLED}?channel=c1&key=k1`)).body as unknown as AssembledPrompt;
  assert.equal(real.sample, false);
  assert.equal(real.guide, guideFor(core, BASE, "c1", AGENT).text);
  assert.equal(real.label, "福利羊毛 · 羊毛助手");

  const withPlugin = (await call(OWNER, "GET", `${PATH_PROMPT_ASSEMBLED}?plugin=hengxin666.todo`)).body as unknown as AssembledPrompt;
  assert.match(withPlugin.guide, /## 插件任务: 点子待办\n\n你是 点子待办 的待办整理员。\n\n### 待办/);
  assert.match(withPlugin.setup, /这个群归插件 "点子待办", 你负责: 把新想法整理成待办。/);
  const own = withPlugin.parts.find((p) => p.kind === "plugin");
  assert.equal(own?.kind === "plugin" && own.text, TODO_PROMPT, "插件自带的 prompt.md 原文, 只读");
  assert.match(own?.kind === "plugin" ? own.source : "", /归插件维护/);

  assert.equal((await call(OWNER, "GET", `${PATH_PROMPT_ASSEMBLED}?channel=c1&key=nope`)).status, 404);
  assert.equal((await call(OWNER, "GET", `${PATH_PROMPT_ASSEMBLED}?plugin=nope`)).status, 404);
});
