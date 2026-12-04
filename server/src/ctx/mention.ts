import {
  CTX_MENTION_MODES,
  CTX_MENTION_PREFIX,
  CTX_SOURCE_TYPE,
  CTX_MENTION_USERS_MAX,
  CTX_SETTING_ISSUER_PREFIX,
  PATH_CHAT_CTX,
  PATH_CTX_GRANT,
  ctxBotName,
  ctxMention,
  ctxMentionAllows,
  type CtxChatBot,
  type CtxChatBots,
  type CtxGrant,
  type CtxMention,
  type CtxMentionMode,
  type Envelope,
} from "@hx-aioa/protocol";
import { canRead } from "../api-chats";
import { CODE_FORBIDDEN, CODE_NOT_FOUND, ERR_FORBIDDEN, GET, PATCH } from "../constants";
import { type Core, ROOM, type ReqCtx, type Route, route } from "../core";
import { ApiFail, json } from "../http";
import { bad, body, idParam, uidOf } from "../projects/access";
import { authorOf, ownerSees } from "../room-access";
import { ctxSees } from "./access";
import { ERR_CTX_MENTION } from "./constants";

const SOURCE_TYPE_USER = "user";

/** 颁发 / 修改时校验谁能 @; list 的账号要存在且非空, 去重。 */
export function mentionArg(core: Core, v: unknown): CtxMention {
  const m = (typeof v === "object" && v !== null ? v : {}) as Record<string, unknown>;
  const mode = m.mode as CtxMentionMode;
  if (!CTX_MENTION_MODES.includes(mode)) throw bad(ERR_CTX_MENTION);
  if (mode !== "list") return { mode };
  const users = Array.isArray(m.users) ? [...new Set(m.users)] : [];
  if (!users.length || users.length > CTX_MENTION_USERS_MAX || !users.every((u) => typeof u === "string" && !!core.users.get(u))) throw bad(ERR_CTX_MENTION);
  return { mode, users: users as string[] };
}

/** 发消息的账号: 人发的带 by; 老的主人设备没有 uid 时算主人; 外接机器人代表它的颁发者 (#321); 其余 (Agent, 插件) 不是账号。 */
export function senderUid(core: Core, ev: Envelope): string | undefined {
  if (ev.by) return ev.by;
  if (ev.source.type === CTX_SOURCE_TYPE && ev.source.id.startsWith(CTX_MENTION_PREFIX)) return core.ctx.store.grant(ev.source.id.slice(CTX_MENTION_PREFIX.length))?.uid;
  return ev.source.type === SOURCE_TYPE_USER ? core.users.ownerId() : undefined;
}

export const mentionAllowed = (core: Core, g: CtxGrant, ev: Envelope) => ctxMentionAllows(g, senderUid(core, ev));

/** 机器人显示名: 默认带颁发者前缀, 系统管理员可在实例设置里关掉。 */
export async function botName(core: Core, g: CtxGrant): Promise<string> {
  const prefix = (await core.config.settings())[CTX_SETTING_ISSUER_PREFIX] !== false;
  const u = core.users.get(g.uid);
  return ctxBotName(u ? u.display || u.name : "", g.name, prefix);
}

function readerOf(c: ReqCtx, channel: string): string {
  const uid = authorOf(c.core, c.who);
  const ok = c.who.owner ? ownerSees(c.core, channel) : !!c.who.member && canRead(c.core, c.who, channel);
  if (!uid || !ok) throw new ApiFail(403, CODE_FORBIDDEN, ERR_FORBIDDEN);
  return uid;
}

async function chatBots(c: ReqCtx): Promise<Response> {
  const channel = decodeURIComponent(c.params[0] ?? "");
  const uid = readerOf(c, channel);
  const now = Date.now();
  const bots: CtxChatBot[] = [];
  for (const g of c.core.ctx.store.live(now)) {
    const u = c.core.users.get(g.uid);
    if (!u || !ctxSees(c.core, g, channel)) continue;
    const canMention = g.perms.includes("listen") && g.triggers.includes("mention") && ctxMentionAllows(g, uid);
    bots.push({ id: ctxMention(g.id), name: await botName(c.core, g), issuer: { id: u.id, name: u.display || u.name }, canMention });
  }
  return json({ bots } satisfies CtxChatBots);
}

async function patchGrant(c: ReqCtx): Promise<Response> {
  const uid = uidOf(c);
  const g = c.core.ctx.store.grant(idParam(c));
  if (!g || g.uid !== uid) throw new ApiFail(404, CODE_NOT_FOUND, "外接令牌不存在");
  const next: CtxGrant = { ...g, mention: mentionArg(c.core, (await body(c)).mention) };
  c.core.ctx.store.update(next);
  return json({ grant: next });
}

export const CTX_MENTION_ROUTES: Route[] = [route(GET, PATH_CHAT_CTX, ROOM, chatBots), route(PATCH, PATH_CTX_GRANT, ROOM, patchGrant)];
