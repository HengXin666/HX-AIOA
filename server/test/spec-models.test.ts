import assert from "node:assert/strict";
import { test } from "node:test";
import {
  PATH_PROMPT_MODEL_ACTIVE,
  PATH_PROMPT_MODELS,
  PATH_PROMPTS,
  SPEC_HARK,
  SPEC_PUSH,
  modelChain,
  resolveSpec,
  sectionBody,
  allModels,
  type PromptList,
  type SpecModel,
  type SpecModelsState,
  type SpecPreview,
} from "@hx-aioa/protocol";
import { handleHttp } from "../src/api";
import type { Core, Principal } from "../src/core";
import { PROMPT_DEFAULTS } from "../src/prompts/defaults";
import { PromptStore, SPEC_KEY } from "../src/prompts/store";
import { OWNER_UID } from "./chat-core";

// 提示词特化模型 (#1780): 下拉预设都实现能切, 切了预览随之变; B 模型继承当前选中, 只改一步, 只存 diff; 还原一步回到父模型
const BASE = "https://hub.test";
const OWNER: Principal = { owner: true };
const KEY: Principal = { owner: false, key: { id: "k1", scopes: ["messages:send"], channels: ["c1"] } as never };
const PARTS = "connect-parts";

function hub(m = new Map<string, unknown>()) {
  const prompts = new PromptStore({ get: async <T>(k: string) => m.get(k) as T | undefined, put: async (k: string, v: unknown) => void m.set(k, v) } as never);
  const frames: { t: string }[] = [];
  const core = { prompts, l2a: { routes: () => [], grants: () => false }, registry: { allow: () => true }, sockets: { toV1Clients: (f: { t: string }) => void frames.push(f) }, users: { ownerId: () => OWNER_UID } } as unknown as Core;
  const call = async (who: Principal, method: string, path: string, body?: unknown) => {
    const res = await handleHttp(core, new Request(BASE + path, { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }), who);
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  return { m, core, frames, call };
}

const enc = encodeURIComponent;
const stepPath = (model: string, step: string) => `${PATH_PROMPT_MODELS}/${enc(model)}/steps/${enc(step)}`;
const preview = async (h: ReturnType<typeof hub>, id: string) => (await h.call(OWNER, "GET", `${PATH_PROMPT_MODELS}/${id}/preview`)).body as unknown as SpecPreview;
const local = (p: SpecPreview) => p.routes.find((r) => r.route === "local")!.text;

test("下拉预设: 默认, Hark 特化, 仅推送都在, 能切; 切换后接入语预览随之变, 提示词表的生效正文也跟着变", async () => {
  const h = hub();
  const st = (await h.call(OWNER, "GET", PATH_PROMPT_MODELS)).body as unknown as SpecModelsState;
  assert.deepEqual(st.presets.map((p) => p.id), ["default", SPEC_HARK, SPEC_PUSH]);
  assert.equal(st.active, "default");
  const def = await preview(h, "default");
  assert.match(local(def), /后台循环 `hxaioa ctx listen`/);
  const hark = await preview(h, SPEC_HARK);
  assert.match(local(hark), /由服务端经网关转进你的对话/);
  assert.doesNotMatch(local(hark), /后台循环 `hxaioa ctx listen`/);
  assert.match(local(hark), /hxaioa ctx login https:\/\/aioa\.example\.com hxc_xxx/, "登录行照样在");
  assert.match(local(await preview(h, SPEC_PUSH)), /只推送, 不接 @ 派活/);

  assert.equal((await h.call(OWNER, "PUT", PATH_PROMPT_MODEL_ACTIVE, { id: SPEC_HARK })).status, 200);
  assert.equal(h.frames.at(-1)?.t, "prompt-models");
  assert.match(h.core.prompts.text(PARTS), /由服务端经网关转进你的对话/);
  const list = (await h.call(OWNER, "GET", PATH_PROMPTS)).body as unknown as PromptList;
  assert.match(list.prompts.find((i) => i.def.id === "ctx-grant")!.preview, /由服务端经网关转进你的对话/);
  assert.equal((await h.call(OWNER, "PUT", PATH_PROMPT_MODEL_ACTIVE, { id: "nope" })).status, 404);
  assert.equal((await h.call(KEY, "GET", PATH_PROMPT_MODELS)).status, 403, "只给主账号");
});

test("B 模型: 继承当前选中, 只改一步其余继承; 存储只存 diff; 还原一步回到父模型; 删模型选中回到父模型", async () => {
  const h = hub();
  await h.call(OWNER, "PUT", PATH_PROMPT_MODEL_ACTIVE, { id: SPEC_HARK });
  const made = await h.call(OWNER, "POST", PATH_PROMPT_MODELS, { name: "我的 B" });
  assert.equal(made.status, 200);
  const b = made.body.model as SpecModel;
  assert.equal(b.extends, SPEC_HARK, "默认继承当前选中");
  assert.deepEqual(b.steps, {});
  // 只重写 keep 一节
  const keep = `${sectionBody(PROMPT_DEFAULTS[PARTS], "keep")}\n每次更新完在群里说一句。`;
  const put = await h.call(OWNER, "PUT", stepPath(b.id, `${PARTS}#keep`), { text: keep });
  assert.equal(put.status, 200, String(put.body.error));
  const saved = (h.m.get("prompt_overrides") as Record<string, unknown>)[SPEC_KEY] as { models: SpecModel[] };
  assert.deepEqual(Object.keys(saved.models[0]!.steps), [`${PARTS}#keep`], "只存改了的那一步");
  assert.equal((saved.models[0]!.steps[`${PARTS}#keep`] as { text: string }).text, keep);
  assert.ok(JSON.stringify(saved).length < keep.length + 400, "不存整份副本");

  const p = await preview(h, b.id);
  assert.deepEqual(p.chain, [b.id, SPEC_HARK, "default"]);
  assert.match(local(p), /每次更新完在群里说一句/);
  assert.match(local(p), /由服务端经网关转进你的对话/, "其余步继承 Hark 特化");
  assert.deepEqual(p.changed.map((c) => c.step).sort(), [`${PARTS}#bot`, `${PARTS}#keep`, `${PARTS}#listen`]);

  // 坏的一步不收: 用了没声明的变量
  assert.equal((await h.call(OWNER, "PUT", stepPath(b.id, `${PARTS}#keep`), { text: "{{oops}}" })).status, 400);
  // 内置预设只读
  assert.equal((await h.call(OWNER, "PUT", stepPath(SPEC_HARK, `${PARTS}#keep`), { text: keep })).status, 400);
  // 去掉登录行的 setup 节被登录把关拦下
  const noLogin = sectionBody(PROMPT_DEFAULTS[PARTS], "setup").replace(/.*hxaioa ctx login.*\n?/, "");
  assert.equal((await h.call(OWNER, "PUT", stepPath(b.id, `${PARTS}#setup`), { text: noLogin })).status, 400);

  assert.equal((await h.call(OWNER, "DELETE", stepPath(b.id, `${PARTS}#keep`))).status, 200);
  assert.doesNotMatch(local(await preview(h, b.id)), /每次更新完在群里说一句/);
  assert.equal((await h.call(OWNER, "DELETE", stepPath(b.id, `${PARTS}#keep`))).status, 404);

  await h.call(OWNER, "PUT", PATH_PROMPT_MODEL_ACTIVE, { id: b.id });
  assert.equal((await h.call(OWNER, "DELETE", `${PATH_PROMPT_MODELS}/${b.id}`)).status, 200);
  assert.equal(((await h.call(OWNER, "GET", PATH_PROMPT_MODELS)).body as unknown as SpecModelsState).active, SPEC_HARK);
});

test("模型链: 子模型的整份改写盖住父模型的分节改写, 比整份改写更近的分节改写叠在上面; 旧的整份覆盖在链之下", () => {
  const base = PROMPT_DEFAULTS[PARTS];
  const parent: SpecModel = { id: "m_parent1", name: "父", extends: "default", builtin: false, note: "", steps: { [`${PARTS}#keep`]: { text: "父的 keep", at: 1, by: "u" } } };
  const whole = base.replace("帮我{{#if again}}", "请帮我{{#if again}}");
  const child: SpecModel = { id: "m_child01", name: "子", extends: parent.id, builtin: false, note: "", steps: { [PARTS]: { text: whole, at: 2, by: "u" } } };
  const grand: SpecModel = { id: "m_grand01", name: "孙", extends: child.id, builtin: false, note: "", steps: { [`${PARTS}#task`]: { text: "孙的任务 {{task}}", at: 3, by: "u" } } };
  const models = allModels({ active: "default", models: [parent, child, grand] });
  const out = resolveSpec(modelChain(models, grand.id), PARTS, base);
  assert.match(out, /请帮我/);
  assert.equal(sectionBody(out, "task"), "孙的任务 {{task}}");
  assert.notEqual(sectionBody(out, "keep"), "父的 keep", "父的分节改写被子的整份改写盖住");
  assert.equal(sectionBody(resolveSpec(modelChain(models, parent.id), PARTS, base), "keep"), "父的 keep");
});

test("旧数据照旧: 没有 @models 时默认模型, 整份覆盖照常生效; 有 @models 时不算失效覆盖", async () => {
  const h = hub(new Map<string, unknown>([["prompt_overrides", { "ctx-grant": { text: "令牌 {{token}}", at: 1, by: "u" }, [SPEC_KEY]: { active: SPEC_PUSH, models: [] } }]]));
  await h.core.prompts.load();
  assert.equal(h.core.prompts.text("ctx-grant"), "令牌 {{token}}");
  assert.deepEqual(h.core.prompts.stale(), []);
  assert.equal(h.core.prompts.active(), SPEC_PUSH);
  assert.match(h.core.prompts.text(PARTS), /只推送, 不接 @ 派活/);
});
