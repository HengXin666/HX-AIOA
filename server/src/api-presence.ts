import { LEGACY_CHAT_MSG, PROTOCOL_VERSION, compatOf, deprecatedCompat, type Compat, AGENT_ACTIVE_STEP_MS, PATH_AGENT_ME, PATH_LEGACY_USE, PATH_CHAT_TYPING, USER_SOURCE_PREFIX, globMatch, type ChatAgentMe, type KeyInfo } from "@hx-aioa/protocol";
import { canRead } from "./api-chats";
import { compatFor } from "./compat";
import { pushActive } from "./chat-sync";
import { AGENT_ACTIVE_PERSIST_MS, CODE_FORBIDDEN, ERR_FORBIDDEN, GET, HISTORY_MAX_LIMIT, OWNER_NAME, POST } from "./constants";
import { type Core, OWNER, type Principal, ROOM, type ReqCtx, type Route, route } from "./core";
import { fail, json } from "./http";
import { ownerSeesRoom } from "./perm";
import { type Attachment, sendFrame } from "./sockets";
import { viaOp } from "./aop/op";
import { legacyList, legacyWs } from "./legacy-use";
// 连上时的临时状态快照: 在线状态与进行中的回合卡 (#22166)
export { liveSnapshot } from "./ctx/turn-store";

const READ_SCOPE = "events:read";

/** key 对应的云 Agent: 名字以群资料里的为准 (改名即时生效), 找不到就用 key 名。 */
export function agentMe(core: Core, key: KeyInfo): ChatAgentMe {
  const hit = core.chats.byKey(key.id);
  if (hit) return { keyId: key.id, name: hit.agent.name, channel: hit.meta.channel, sourceId: hit.agent.sourceId, reads: key.channels };
  return { keyId: key.id, name: key.name, reads: key.channels, ...(key.sourceId ? { sourceId: key.sourceId } : {}) };
}

function saveActive(core: Core, keyId: string, at: number): void {
  const hit = core.chats.byKey(keyId);
  if (!hit || (hit.agent.active ?? 0) >= at) return;
  core.chats.replaceChat({ ...hit.meta, agents: (hit.meta.agents ?? []).map((x) => (x.keyId === keyId ? { ...x, active: at } : x)) });
}

/**
 * Agent 有动作 (拉消息, 发消息, 拉指令, 长连): 活跃时间记在内存, 每 2 分钟最多推一帧 agent_active 给主人;
 * 库里的值比现在早 6 小时以上才落一次库 (#129 #1400), 不再整份重写群资料也不让各端重拉; 视图合进内存值。
 */
export function touchAgent(core: Core, keyId: string, now = Date.now()): void {
  const hit = core.chats.byKey(keyId);
  if (!hit) return;
  // 重新接入后旧密钥的活跃时间不算: 新密钥第一次被用要立刻落库, 客户端据此判断 "新密钥已送达" (#201)
  const saved = (hit.agent.active ?? 0) > (hit.agent.rotated ?? 0) ? hit.agent.active! : 0;
  if (now - Math.max(saved, core.chats.active.get(keyId) ?? 0) < AGENT_ACTIVE_STEP_MS) return;
  core.chats.active.set(keyId, now);
  pushActive(core, hit.meta.channel, keyId, now);
  if (now - saved >= AGENT_ACTIVE_PERSIST_MS) saveActive(core, keyId, now);
}

/** 每 30 分钟的 cron: 库里的活跃时间旧于 6 小时 (或新密钥还没落过) 才把内存值落库 (#1400), 返回写了几个。 */
export function flushActive(core: Core): number {
  let n = 0;
  for (const [keyId, at] of core.chats.active) {
    const a = core.chats.byKey(keyId)?.agent;
    if (!a || at <= (a.active ?? 0)) continue;
    const saved = (a.active ?? 0) > (a.rotated ?? 0) ? a.active! : 0;
    if (at - saved < AGENT_ACTIVE_PERSIST_MS) continue;
    saveActive(core, keyId, at);
    n += 1;
  }
  return n;
}

/** HTTP 拉群消息的是 Agent 时记一次 "在监听"。 */
export function notePoll(core: Core, who: Principal, channel: string): void {
  if (who.owner || who.member) return;
  core.presence.polled(channel, who.key.id, agentMe(core, who.key).name);
  touchAgent(core, who.key.id);
}

/** CLI 长连 (role=chat): 只有带读权限的 key; 主人用访问令牌连时读全部。 */
export function mayListen(who: Principal): boolean {
  return who.owner || (!who.member && who.key.scopes.includes(READ_SCOPE));
}

/** CLI 长连接上: 记下能读的群与名字, 返回给 welcome 的身份; 群密钥连上记一次旧入口调用 (#1195)。 */
export function chatConnected(core: Core, ws: WebSocket, att: Attachment, who: Principal, req: Request): ChatAgentMe {
  const me: ChatAgentMe = who.owner ? { keyId: "", name: OWNER_NAME, reads: ["*"] } : agentMe(core, who.key);
  if (!who.owner) {
    touchAgent(core, who.key.id);
    legacyWs(core, who.key.id, me, req);
  }
  att.reads = me.reads;
  att.name = me.name;
  ws.serializeAttachment(att);
  return me;
}

/** role=chat 已废弃 (#1195): 握手一律带 compat, 兼容的升到 update 并说明改订 /ctx/stream, 旧版 CLI 会提示更新。 */
export const chatCompat = (url: URL): Compat => deprecatedCompat(compatFor(url) ?? compatOf(undefined, PROTOCOL_VERSION), LEGACY_CHAT_MSG);

/** welcome 之后补发 since 之后能读的群消息。 */
export async function chatBacklog(core: Core, ws: WebSocket, who: Principal, since: number): Promise<void> {
  if (!Number.isFinite(since)) return;
  for (const ev of await core.store.since(since, HISTORY_MAX_LIMIT)) {
    const ch = ev.channel;
    if (ch && canRead(core, who, ch)) sendFrame(ws, { t: "ev", ev });
  }
}

/** 长连接上的 typing 帧: 人按账号, CLI 按 key。 */
export function typingFrom(core: Core, att: Attachment, channel: string): void {
  if (att.role === "chat") {
    if (att.keyId && (att.reads ?? []).some((p) => globMatch(p, channel))) core.presence.typed(channel, att.keyId, att.name ?? att.keyId);
    return;
  }
  if (att.role !== "client") return;
  if (att.member ? !(att.uid && core.rooms.member(channel, att.uid)) : !ownerSeesRoom(core, channel)) return;
  const user = att.uid ? core.users.get(att.uid) : undefined;
  const id = att.uid ? USER_SOURCE_PREFIX + att.uid : att.device;
  core.presence.typed(channel, id, user?.display || user?.name || OWNER_NAME);
}

// Agent 用 HTTP 报 "正在输入" (CLI 的 typing 命令); 人走长连接
function postTyping(c: ReqCtx): Response {
  const channel = decodeURIComponent(c.params[0] ?? "");
  if (c.who.owner || c.who.member || !canRead(c.core, c.who, channel)) return fail(403, ERR_FORBIDDEN, CODE_FORBIDDEN);
  c.core.presence.typed(channel, c.who.key.id, agentMe(c.core, c.who.key).name);
  return json({ ok: true });
}

function getMe(c: ReqCtx): Response {
  if (c.who.owner || c.who.member) return fail(403, ERR_FORBIDDEN, CODE_FORBIDDEN);
  return json({ me: agentMe(c.core, c.who.key) });
}

export const PRESENCE_ROUTES: Route[] = [
  route(POST, PATH_CHAT_TYPING, ROOM, postTyping),
  route(GET, PATH_AGENT_ME, ROOM, viaOp("patrol.me", getMe)),
  route(GET, PATH_LEGACY_USE, OWNER, (c) => json(legacyList(c.core))),
];
