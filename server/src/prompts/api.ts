import {
  AG_SCOPE,
  checkPrompt,
  PATH_CLIENT_PROMPTS,
  PATH_PROMPT,
  PATH_PROMPT_ASSEMBLED,
  PATH_PROMPTS,
  PATH_PROBE_PROMPTS,
  probePrompts,
  promptDef,
  SETUP_TASK_FILL,
  SETUP_TASK_KEEP,
  SETUP_TASK_MARK,
  taskTemplates,
  type ClientPrompts,
  type ProbePrompts,
  type PromptDef,
  type PromptList,
  type PromptsFrame,
} from "@hx-aioa/protocol";
import { baseOf } from "../api-chats";
import { CODE_NOT_FOUND, DELETE, GET, PUT } from "../constants";
import { OWNER, type ReqCtx, type Route, route } from "../core";
import { fail, json, readJson } from "../http";
import { assemble } from "./assemble";
import { checkLogin } from "./guard";

// 提示词页 (#313) 的接口: 只给主账号; 改动广播 prompts 帧, 专属指令的版本随之变 (agent-sync 的 GUIDE_INPUTS)
const idOf = (c: ReqCtx) => decodeURIComponent(c.params[0] ?? "");

function defOf(c: ReqCtx): PromptDef | Response {
  const id = idOf(c);
  return promptDef(id) ?? fail(404, `没有提示词 ${id}`, CODE_NOT_FOUND);
}

function changed(c: ReqCtx, def: PromptDef): Response {
  const item = c.core.prompts.item(def);
  c.core.sockets.toV1Clients({ t: "prompts", item } satisfies PromptsFrame);
  return json({ item });
}

async function put(c: ReqCtx): Promise<Response> {
  const def = defOf(c);
  if (def instanceof Response) return def;
  const body = (await readJson(c.req)) as { text?: unknown } | undefined;
  if (typeof body?.text !== "string") return fail(400, "缺少正文 text");
  const bad = checkPrompt(body.text, def) ?? checkLogin(c.core.prompts, def.id, body.text);
  if (bad) return fail(400, bad);
  await c.core.prompts.set(def.id, body.text, c.who.owner ? (c.who.user?.id ?? c.core.users.ownerId()) : c.who.key.id);
  return changed(c, def);
}

// 恢复默认; 注册表里已没有的 id 只清掉那条失效的覆盖
async function reset(c: ReqCtx): Promise<Response> {
  const id = idOf(c);
  const def = promptDef(id);
  if (def) {
    await c.core.prompts.reset(def.id);
    return changed(c, def);
  }
  return (await c.core.prompts.reset(id)) ? json({ ok: true }) : fail(404, `没有提示词 ${id}`, CODE_NOT_FOUND);
}

async function assembled(c: ReqCtx): Promise<Response> {
  const q = c.url.searchParams;
  await c.core.chats.feed.load(c.core);
  const out = assemble(c.core, baseOf(c.url), { channel: q.get("channel") ?? undefined, key: q.get("key") ?? undefined, plugin: q.get("plugin") ?? undefined });
  return typeof out === "string" ? fail(404, out, CODE_NOT_FOUND) : json(out);
}

// 接入向导与 Agent GUI 用的生效正文; 同接入 Agent 的接口一样只给主账号
const clientPrompts = (c: ReqCtx): Response =>
  json({ tasks: taskTemplates(c.core.prompts.text("task-templates")), issue: c.core.prompts.text("issue-session"), marks: { mark: SETUP_TASK_MARK, fill: SETUP_TASK_FILL, keep: SETUP_TASK_KEEP } } satisfies ClientPrompts);

export const PROMPT_ROUTES: Route[] = [
  route(GET, PATH_CLIENT_PROMPTS, OWNER, clientPrompts),
  // 探针连上 Hub 时取, 用它自己的 key (带 probe:agent)
  route(GET, PATH_PROBE_PROMPTS, AG_SCOPE, (c) => json(probePrompts((id) => c.core.prompts.text(id)) satisfies ProbePrompts)),
  route(GET, PATH_PROMPTS, OWNER, (c) => json({ prompts: c.core.prompts.items(), stale: c.core.prompts.stale() } satisfies PromptList)),
  route(GET, PATH_PROMPT_ASSEMBLED, OWNER, assembled),
  route(PUT, PATH_PROMPT, OWNER, put),
  route(DELETE, PATH_PROMPT, OWNER, reset),
];
