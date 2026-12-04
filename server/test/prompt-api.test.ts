import assert from "node:assert/strict";
import { test } from "node:test";
import { PATH_PROMPTS, type PromptItem, type PromptList } from "@hx-aioa/protocol";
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
    l2a: { routes: () => [] },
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

test("提示词接口只给主账号: 子号与接入密钥一律 403", async () => {
  const { call } = hub();
  for (const who of [memberWho("u_bob"), KEY]) {
    assert.equal((await call(who, "GET", PATH_PROMPTS)).status, 403);
    assert.equal((await call(who, "PUT", `${PATH_PROMPTS}/${ID}`, { text: "x" })).status, 403);
    assert.equal((await call(who, "DELETE", `${PATH_PROMPTS}/${ID}`)).status, 403);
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
  assert.match(String((await call(OWNER, "PUT", `${PATH_PROMPTS}/setup-new`, { text: "只写 {{install}} {{setup}} {{mark}} {{fill}}" })).body.error), /缺少必填变量: \{\{key\}\}/);
  const ok = await call(OWNER, "PUT", `${PATH_PROMPTS}/${ID}`, { text: "令牌 {{token}}" });
  assert.equal(ok.status, 200);
  assert.equal((ok.body.item as PromptItem).override?.by, OWNER_UID);
  assert.equal(core.prompts.text(ID), "令牌 {{token}}");
  assert.deepEqual(frames.map((f) => (f as { t: string; item: PromptItem }).item.effective), ["令牌 {{token}}"]);
  assert.equal((frames[0] as { t: string }).t, "prompts");
  const back = await call(OWNER, "DELETE", `${PATH_PROMPTS}/${ID}`);
  assert.equal((back.body.item as PromptItem).effective, PROMPT_DEFAULTS[ID]);
  assert.equal(frames.length, 2);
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
