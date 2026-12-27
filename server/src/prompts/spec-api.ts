import {
  PATH_PROMPT_MODEL,
  PATH_PROMPT_MODEL_ACTIVE,
  PATH_PROMPT_MODEL_PREVIEW,
  PATH_PROMPT_MODEL_STEP,
  PATH_PROMPT_MODELS,
  PATH_PROMPT_VENDOR_STEP,
  type SpecCreate,
  type SpecModelsFrame,
} from "@hx-aioa/protocol";
import { CODE_NOT_FOUND, DELETE, GET, POST, PUT } from "../constants";
import { OWNER, type ReqCtx, type Route, route } from "../core";
import { fail, json, readJson } from "../http";
import { checkLogin } from "./guard";

// 提示词特化模型 (#1780) 的接口: 只给主账号, 与提示词页同权限; 改动广播 prompt-models 帧, 两端据此重拉提示词表 (选中的模型一换, 每份的生效正文都可能变)
const param = (c: ReqCtx, i: number) => decodeURIComponent(c.params[i] ?? "");
const byOf = (c: ReqCtx) => (c.who.owner ? (c.who.user?.id ?? c.core.users.ownerId()) : c.who.key.id);
const NOT_FOUND = /^没有/;

function changed(c: ReqCtx, extra: Record<string, unknown> = {}): Response {
  const state = c.core.prompts.modelsState();
  c.core.sockets.toV1Clients({ t: "prompt-models", state } satisfies SpecModelsFrame);
  return json({ ...extra, state });
}

const bad = (msg: string) => (NOT_FOUND.test(msg) ? fail(404, msg, CODE_NOT_FOUND) : fail(400, msg));

async function create(c: ReqCtx): Promise<Response> {
  const body = (await readJson(c.req)) as Partial<SpecCreate> | undefined;
  if (typeof body?.name !== "string") return fail(400, "缺少模型名 name");
  const out = await c.core.prompts.createModel({ name: body.name, ...(typeof body.extends === "string" ? { extends: body.extends } : {}) });
  return typeof out === "string" ? bad(out) : changed(c, { model: out });
}

async function activate(c: ReqCtx): Promise<Response> {
  const body = (await readJson(c.req)) as { id?: unknown } | undefined;
  if (typeof body?.id !== "string") return fail(400, "缺少模型 id");
  const out = await c.core.prompts.setActive(body.id);
  return out ? bad(out) : changed(c);
}

async function putStep(c: ReqCtx): Promise<Response> {
  const body = (await readJson(c.req)) as { text?: unknown } | undefined;
  if (typeof body?.text !== "string") return fail(400, "缺少正文 text");
  const out = await c.core.prompts.putStep(param(c, 0), param(c, 1), body.text, byOf(c), (book, prompt, full) => checkLogin(book, prompt, full));
  return typeof out === "string" ? bad(out) : changed(c, { model: out });
}

async function resetStep(c: ReqCtx): Promise<Response> {
  const out = await c.core.prompts.resetStep(param(c, 0), param(c, 1));
  if (out === false) return fail(404, `这一步没改过 ${param(c, 1)}`, CODE_NOT_FOUND);
  return typeof out === "string" ? bad(out) : changed(c, { model: out });
}

async function remove(c: ReqCtx): Promise<Response> {
  const out = await c.core.prompts.removeModel(param(c, 0));
  return out ? bad(out) : changed(c);
}

async function putVendorStep(c: ReqCtx): Promise<Response> {
  const body = (await readJson(c.req)) as { text?: unknown } | undefined;
  if (typeof body?.text !== "string") return fail(400, "缺少正文 text");
  const out = await c.core.prompts.putVendorStep(param(c, 0), param(c, 1), body.text, byOf(c), (book, prompt, full) => checkLogin(book, prompt, full));
  return typeof out === "string" ? bad(out) : changed(c, { model: out });
}

async function resetVendorStep(c: ReqCtx): Promise<Response> {
  const out = await c.core.prompts.resetVendorStep(param(c, 0), param(c, 1));
  if (out === false) return fail(404, `这一步没给这个厂商改过 ${param(c, 1)}`, CODE_NOT_FOUND);
  return typeof out === "string" ? bad(out) : changed(c, { model: out });
}

function preview(c: ReqCtx): Response {
  const out = c.core.prompts.modelPreview(param(c, 0), c.url.searchParams.get("step") ?? undefined);
  return typeof out === "string" ? bad(out) : json(out);
}

export const SPEC_ROUTES: Route[] = [
  route(GET, PATH_PROMPT_MODELS, OWNER, (c) => json(c.core.prompts.modelsState())),
  route(POST, PATH_PROMPT_MODELS, OWNER, create),
  route(PUT, PATH_PROMPT_MODEL_ACTIVE, OWNER, activate),
  route(GET, PATH_PROMPT_MODEL_PREVIEW, OWNER, preview),
  route(PUT, PATH_PROMPT_MODEL_STEP, OWNER, putStep),
  route(DELETE, PATH_PROMPT_MODEL_STEP, OWNER, resetStep),
  route(DELETE, PATH_PROMPT_MODEL, OWNER, remove),
  route(PUT, PATH_PROMPT_VENDOR_STEP, OWNER, putVendorStep),
  route(DELETE, PATH_PROMPT_VENDOR_STEP, OWNER, resetVendorStep),
];
