import {
  TODO_PLUGIN,
  EXT_ACCESS,
  EXT_MAX_HOURS,
  EXT_TTL_HOURS,
  PATH_EXT_MCP,
  PATH_EXT_MD,
  PATH_TODO_EXT,
  PATH_TODO_EXT_ONE,
  pluginChannel,
  type ExtAccess,
  type ExtKeyCreated,
  type ExtKeyInfo,
  type KeyInfo,
} from "@hx-aioa/protocol";
import { baseOf } from "../api-chats";
import { CODE_FORBIDDEN, DELETE, ERR_FORBIDDEN, GET, POST } from "../constants";
import { type Core, type Handler, OWNER, type Principal, type ReqCtx, ROOM, type Route, route } from "../core";
import { fail, json, readJson, pathParam } from "../http";
import { seenRoom } from "../room-access";
import { mcp } from "./mcp";
import { todosMarkdown } from "./todo-md";
import { todoSvc } from "./todo-svc";

const HOUR = 3_600_000;
const EXT_RATE = 60;
const EXT_DEFAULT_NAME = "外部接入";
// 不带 channel 时默认点子待办群
export const DEFAULT_TODO_CHANNEL = pluginChannel(TODO_PLUGIN);

const p = (c: ReqCtx, i: number) => pathParam(c.params, i);
const infoOf = (k: KeyInfo): ExtKeyInfo => ({ id: k.id, name: k.name, access: k.ext!, prefix: k.prefix, created: k.created, ...(k.expires ? { expires: k.expires } : {}), ...(k.used ? { used: k.used } : {}) });

/** 外部接入能碰的群: ext key 只有自己那个群; 主人用 ?channel= 指定。 */
export function extChannel(c: ReqCtx): string | null {
  if (c.who.owner) return c.url.searchParams.get("channel") || DEFAULT_TODO_CHANNEL;
  return !c.who.member && c.who.key.ext ? (c.who.key.channels[0] ?? null) : null;
}

export const extWritable = (who: Principal) => who.owner || (!who.member && who.key.ext === "write");

/** 这个群还有效的外部接入密钥 (过期的不列)。 */
export function extKeysOf(core: Core, channel: string, now = Date.now()): ExtKeyInfo[] {
  return core.registry.keys().filter((k) => k.ext && k.channels[0] === channel && !(k.expires && k.expires < now)).map(infoOf);
}

/** 发一把只碰这个群待办的密钥: hours 为 0 不过期; key 只在这里给一次。接口与插件详情界面 (#1362) 共用。 */
export async function issueExtKey(core: Core, channel: string, inp: { name?: unknown; access?: unknown; hours?: unknown }, base: string): Promise<ExtKeyCreated | string> {
  const name = typeof inp.name === "string" && inp.name.trim() ? inp.name.trim().slice(0, 40) : EXT_DEFAULT_NAME;
  const access: ExtAccess = (EXT_ACCESS as readonly unknown[]).includes(inp.access) ? (inp.access as ExtAccess) : "read";
  const hours = inp.hours === undefined ? EXT_TTL_HOURS : Number(inp.hours);
  if (!Number.isInteger(hours) || hours < 0 || hours > EXT_MAX_HOURS) return `hours 为 0 (不过期) 到 ${EXT_MAX_HOURS}`;
  const { info, key } = await core.registry.createKey({ name, scopes: [], channels: [channel], ratePerMin: EXT_RATE });
  info.ext = access;
  if (hours) info.expires = Date.now() + hours * HOUR;
  core.registry.saveKey(info);
  return { info: infoOf(info), key, mcp: `${base}${PATH_EXT_MCP}`, md: `${base}${PATH_EXT_MD}?key=${key}` };
}

/** 吊销这个群的一把接入密钥; 不是这个群的或不是接入密钥返回 false。 */
export function revokeExtKey(core: Core, channel: string, id: string): boolean {
  const k = core.registry.key(id);
  if (!k?.ext || k.channels[0] !== channel) return false;
  core.registry.deleteKey(k.id);
  return true;
}

const list = (c: ReqCtx): Response => json({ keys: extKeysOf(c.core, p(c, 0)) });

async function create(c: ReqCtx): Promise<Response> {
  const b = ((await readJson(c.req)) ?? {}) as { name?: unknown; access?: unknown; hours?: unknown };
  const r = await issueExtKey(c.core, p(c, 0), b, baseOf(c.url));
  return typeof r === "string" ? fail(400, r) : json(r);
}

const remove = (c: ReqCtx): Response => (revokeExtKey(c.core, p(c, 0), p(c, 1)) ? json({ ok: true }) : fail(404, "没有这把接入密钥", "not_found"));

function md(c: ReqCtx): Response {
  const channel = extChannel(c);
  if (!channel) return fail(403, ERR_FORBIDDEN, CODE_FORBIDDEN);
  const all = c.url.searchParams.get("all") === "1";
  const text = todosMarkdown(c.core.chats.chat(channel)?.title || channel, todoSvc(c.core).todos.list(channel), { all });
  return new Response(text, { headers: { "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": "no-store" } });
}

// 外部接入只碰待办: 主人停用了待办插件就当接口不存在 (插件宿主按主人门控)
export const EXT_ROUTES: Route[] = [
  route(GET, PATH_TODO_EXT, OWNER, seenRoom(list)),
  route(POST, PATH_TODO_EXT, OWNER, seenRoom(create)),
  route(DELETE, PATH_TODO_EXT_ONE, OWNER, seenRoom(remove)),
  route(GET, PATH_EXT_MD, ROOM, md),
  route(POST, PATH_EXT_MCP, ROOM, mcp),
];
