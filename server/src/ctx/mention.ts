import {
  wsBlockLine,
  wsBlockOf,
  CTX_MENTION_MODES,
  CTX_MENTION_PREFIX,
  CTX_BOTS_FRAME,
  type CtxBotsFrame,
  CTX_REACH_FRAME,
  type CtxReachFrame,
  MENTION_AGENT_PREFIX,
  CTX_MENTION_USERS_MAX,
  CTX_SETTING_ISSUER_PREFIX,
  CTX_SOURCE_TYPE,
  PATH_CHAT_CTX,
  PATH_CHAT_MENTION_STATUS,
  PATH_CHAT_MENTION_STATUSES,
  MENTION_STATUS_SEQS_Q,
  MENTION_STATUS_BATCH_MAX,
  type MentionDeliveriesAt,
  type MentionDelivery,
  PATH_CHAT_TURN_RECORD,
  PATH_CHAT_TURNS,
  type ChatTurns,
  TURN_RECORD_DENIED,
  TURN_RECORD_LIMIT,
  TURN_RECORD_ONLY_LINK,
  TURN_RECORD_ONLY_Q,
  type TurnRecord,
  type TurnRecordItem,
  parseDispatch,
  PATH_CTX_GRANT,
  ctxBotName,
  ctxMention,
  ctxMentionAllows,
  ctxSourceId,
  ctxPrefixOn,
  agentNameTaken,
  agentNameError,
  agentNameKey,
  AGENT_NAME_TAKEN,
  featuredOf,
  SETTING_CONNECT_FEATURED,
  SETTING_CONNECT_TEMPLATES,
  templatesOf,
  pollAgentView,
  roomAgentNames,
  AGENT_KINDS,
  agentRootPerms,
  CTX_PERMS,
  CTX_PERMS_LOG_MAX,
  type CtxPerm,
  type CtxChatBot,
  type CtxChatBots,
  type CtxGrant,
  type CtxMention,
  type CtxMentionMode,
  type CtxScope,
  type MentionDeliveries,
  type Envelope,
  type SourceRef,
} from "@hx-aioa/protocol";
import { canRead } from "../api-chats";
import { syncChat } from "../chat-sync";
import { senderUid } from "../bots";
import { CODE_CONFLICT, CODE_FORBIDDEN, CODE_NOT_FOUND, ERR_FORBIDDEN, GET, PATCH } from "../constants";
import { type Core, ROOM, type ReqCtx, type Route, route } from "../core";
import { ApiFail, json } from "../http";
import { eventText } from "../event-text";
import { groupOf } from "../store";
import { connectTemplates, gatewayOnline, grantMode, grantProfile, grantReconfigure, grantScope, mentionStatus, turnRecord, resolveFace, workCard, type GrantPoints } from "./grant-points";
import { bad, body, idParam, uidOf } from "../projects/access";
import { ctxCanSee, kindPermsOk, ownerSeesRoom } from "../perm";
import { authorOf } from "../room-access";
import { checkTarget, ctxRooms, scopeArg } from "./access";
import { ERR_AVATAR_MISSING, ERR_CTX_MENTION, ERR_CTX_PERMS, ERR_CTX_PERMS_NARROWED } from "./constants";
import { aop } from "../aop/run";
import { replayTurns } from "./turn-store";
import { turnSide } from "./replace-side";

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

const READ_STEP = "读其他群";
// 机器人发言者按机器人身份判断 (bots.ts)
export const mentionAllowed = (core: Core, g: CtxGrant, ev: Envelope) => ctxMentionAllows(g, senderUid(core, ev));

// 撞名时加序号, 写法同 defaultAgentName (Hark 2); 不截短, 带前缀的名字可能超过令牌名上限
function numbered(base: string, taken: readonly string[]): string {
  for (let i = 1; ; i++) {
    const name = i === 1 ? base : `${base} ${i}`;
    if (!agentNameTaken(name, taken)) return name;
  }
}

/** 本群已接入令牌的显示名 (#599 #661): 就是主人起的名称 (系统管理员显式打开才带颁发者前缀); 按接入先后排, 与本群定时巡群 Agent 或更早接入的令牌撞名 (agentNameKey) 时加序号。 */
async function roomBotNames(core: Core, channel: string, grants: readonly CtxGrant[]): Promise<Map<string, string>> {
  const prefix = ctxPrefixOn((await core.config.settings())[CTX_SETTING_ISSUER_PREFIX]);
  // 范围令牌 (channel 为空) 不查群资料: 空查一次也占掉一次单查额度 (#1531)
  const taken = ((channel ? core.chats.chat(channel) : null)?.agents ?? []).map((a) => a.name);
  const names = new Map<string, string>();
  const at = (g: CtxGrant) => g.joined ?? g.created;
  for (const g of [...grants].sort((a, b) => at(a) - at(b) || a.created - b.created || a.id.localeCompare(b.id))) {
    const u = core.users.get(g.uid);
    const name = numbered(ctxBotName(u ? u.display || u.name : "", g.name, prefix), taken);
    taken.push(name);
    names.set(g.id, name);
  }
  return names;
}

/** 切点 agent.kinds (#1168, H1 H24): core 是协议 AGENT_KINDS 与实例设置 connectFeatured (没设用 FEATURED_PRODUCTS); 在读名单与颁发校验都只经它取种类。 */
export async function agentKinds(core: Core, uid: string, channel: string): Promise<GrantPoints["agent.kinds"]["out"]> {
  const settings = await core.config.settings();
  return aop.run(core, "agent.kinds", { uid, channel }, async () => ({ kinds: AGENT_KINDS, featured: featuredOf(settings[SETTING_CONNECT_FEATURED]) }));
}

/** 机器人在某群的显示名, 与本群在读列表的 name 一致; channel 为空 (范围令牌的 "已接入") 时不消歧。 */
export async function botName(core: Core, g: CtxGrant, channel: string): Promise<string> {
  const grants = roomGrants(core, channel, Date.now()).filter((x) => x.id !== g.id && x.joined);
  return (await roomBotNames(core, channel, [...grants, g])).get(g.id)!;
}

/** 外接令牌在某群的发言者: 回帖与 "已接入" 用同一个来源, 名字同 botName。 */
// 种类盖在来源上 (#586): 令牌过期或结束后旧消息仍按种类显示; 接入方式 (#904, 切点 agent.grant.mode) 也盖上, 群流按它分桥接与非桥接排法
// 头像 (#1839, 切点 agent.face) 也盖上: 手机系统推送只有这条信封, 拿不到在读列表
export async function ctxSource(core: Core, g: CtxGrant, channel: string): Promise<SourceRef> {
  const { mode } = await grantMode(core, g);
  const face = await grantFace(core, g, await agentKinds(core, g.uid, channel));
  return { id: ctxSourceId(g.id), name: await botName(core, g, channel), type: CTX_SOURCE_TYPE, kind: g.kind, mode, ...(Object.keys(face).length ? { face } : {}) };
}

/** 外接令牌的头像, 经切点 agent.face; 在读列表与发言者同一个。 */
const grantFace = (core: Core, g: CtxGrant, { kinds, featured }: Awaited<ReturnType<typeof agentKinds>>) =>
  resolveFace(core, { grant: g, family: kinds[g.kind].family, featured, ...(g.avatar ? { avatar: g.avatar } : {}), ...(g.faceSeed ? { seed: g.faceSeed } : {}), ...(g.product ? { product: g.product } : {}) });

function readerOf(c: ReqCtx, channel: string): string {
  const uid = authorOf(c.core, c.who);
  const ok = c.who.owner ? ownerSeesRoom(c.core, channel) : !!c.who.member && canRead(c.core, c.who, channel);
  if (!uid || !ok) throw new ApiFail(403, CODE_FORBIDDEN, ERR_FORBIDDEN);
  return uid;
}

const liveGrants = (core: Core, now: number) => core.ctx.store.live(now).filter((g) => core.users.get(g.uid));
const seeing = (core: Core, live: CtxGrant[], channel: string) => live.filter((g) => ctxCanSee(core, g, channel));
const roomGrants = (core: Core, channel: string, now: number) => seeing(core, liveGrants(core, now), channel);
// 只有接入成功 (joined) 的令牌占名 (#661): 没接入或接入失败的不挡后来的同名
const namesIn = (core: Core, live: CtxGrant[], channel: string, exceptKey?: string): string[] =>
  roomAgentNames({ bots: seeing(core, live, channel).filter((g) => g.joined).map((g) => ({ label: g.name })), agents: core.chats.chat(channel)?.agents?.filter((a) => a.keyId !== exceptKey) });
/** 群里所有已接入 Agent 的名字 (含别人接入的): 已接入的令牌名 (不带颁发者前缀, 含覆盖本群的范围令牌) 与本群定时巡群的 Agent; 接入与改名时据此判重名, 默认名据此避开 (#586 #661)。exceptKey: 改名时去掉它自己。 */
export const roomNames = (core: Core, channel: string, now = Date.now(), exceptKey?: string): string[] => namesIn(core, liveGrants(core, now), channel, exceptKey);
/** 范围令牌将要读的每个群里的 Agent 名字 (#593); 在读的令牌只取一次, 只取名字。 */
export function scopeNames(core: Core, uid: string, scope: CtxScope, now = Date.now()): string[] {
  const live = liveGrants(core, now);
  return ctxRooms(core, { uid, scope }).flatMap((ch) => namesIn(core, live, ch));
}

/**
 * 网关连通变了 (#1719 第三刀): 这些令牌出现在哪些群的在读里, 就经切点 agent.gateway.online 取一次连通 (刚有回应, 不会再探),
 * 推给那个群看得到在读的人 (同 presence), 右栏据此换 reach, 不再每分钟重读。
 */
export async function pushReach(core: Core, gids: ReadonlySet<string>, now = Date.now()): Promise<void> {
  for (const g of liveGrants(core, now)) {
    if (!gids.has(g.id) || !g.joined || !g.target) continue;
    for (const channel of ctxRooms(core, g)) {
      if (!ctxCanSee(core, g, channel)) continue;
      const { reach } = await gatewayOnline(core, { grant: g, channel, now }).catch(() => ({}) as { reach?: undefined });
      if (!reach) continue;
      const members = new Set(core.rooms.members(channel).map((m) => m.member));
      core.sockets.toChannel(members, { t: CTX_REACH_FRAME, channel, bot: ctxMention(g.id), reach } satisfies CtxReachFrame);
    }
  }
}

async function chatBots(c: ReqCtx): Promise<Response> {
  const channel = decodeURIComponent(c.params[0] ?? "");
  return json(await botsView(c.core, channel, readerOf(c, channel)));
}

/** 工作区不通的整句 (#2024): 报到了的桥接 Agent (有网关目标) 按 wsBlockOf 判, 自检过的给自检结论; 两端右栏照 ctxOnlineOf 画成离线带原因。 */
function wsOf(g: CtxGrant): { ws?: string } {
  if (!g.joined || (!g.target && !g.wsCheck)) return {};
  const block = wsBlockOf(g);
  return block ? { ws: wsBlockLine(block) } : {};
}

/** 这个人看到的本群在读 (GET chats/{群}/ctx 与 ctx_bots 帧同一份, #1913)。 */
export async function botsView(core: Core, channel: string, uid: string): Promise<CtxChatBots> {
  const c = { core };
  const bots: CtxChatBot[] = [];
  // 没接入的只给颁发人看 (#661), 标未接入, 不进显示名排序
  const grants = roomGrants(c.core, channel, Date.now()).filter((g) => g.joined || g.uid === uid);
  const names = await roomBotNames(c.core, channel, grants.filter((g) => g.joined));
  const settings = await c.core.config.settings();
  const { kinds, featured } = await agentKinds(c.core, uid, channel);
  const now = Date.now();
  // 网关连通 (#861) 各把并行取, 同一网关的探测由插件合并
  const reach = new Map(await Promise.all(grants.filter((g) => g.joined && g.target).map(async (g) => [g.id, (await gatewayOnline(c.core, { grant: g, channel, now }).catch(() => ({}) as { reach?: undefined })).reach] as const)));
  for (const g of grants) {
    const u = c.core.users.get(g.uid)!;
    const joined = !!g.joined;
    const { mode } = await grantMode(c.core, g);
    const canMention = joined && mode !== "readonly" && ctxMentionAllows(g, uid);
    const face = await grantFace(c.core, g, { kinds, featured });
    const { editable } = await grantProfile(c.core, { grant: g, by: uid });
    const { card, progress } = joined ? await workCard(c.core, { grant: g, channel }) : {};
    bots.push({ id: ctxMention(g.id), name: names.get(g.id) ?? g.name, label: g.name, kind: g.kind, mode, face, ...(g.product ? { product: g.product } : {}), ...(g.target ? { target: g.target } : {}), ...(g.archive === false ? { archive: false } : {}), ...(g.feed === false ? { feed: false } : {}), ...(reach.get(g.id) ? { reach: reach.get(g.id) } : {}), ...wsOf(g), ...(g.group ? { group: g.group } : {}), issuer: { id: u.id, name: u.display || u.name }, canMention, ...(editable ? { canEdit: true } : {}), joined, ...(g.scope.kind === "room" && g.scope.topic ? { topic: g.scope.topic } : {}), ...(card ? { card } : progress ? { progress } : {}) });
  }
  // 定时巡群的图是群主在 Agent 设置里换的发送者头像 (#711)
  const senders = c.core.pipeline.senders;
  const polls = await Promise.all(
    (c.core.chats.chat(channel)?.agents ?? []).map(async (a) => {
      const avatar = senders?.get(a.sourceId)?.avatar;
      return pollAgentView(a, await resolveFace(c.core, { sourceId: a.sourceId, family: "cloud", featured, ...(avatar ? { avatar } : {}), ...(a.product ? { product: a.product } : {}) }));
    }),
  );
  // 模板切面出错只让模板区报错 (#705), 不拖垮在读与产品清单
  const tpl = await connectTemplates(c.core, { uid, channel, templates: templatesOf(settings[SETTING_CONNECT_TEMPLATES]) }).then(
    (r) => ({ templates: r.templates }),
    (e: unknown) => ({ templates: [], templatesError: e instanceof Error ? e.message : String(e) }),
  );
  return { bots, polls, featured, ...tpl } satisfies CtxChatBots;
}

/** 一条消息里 @ 到的外接 Agent 与定时巡群 (#752) 各自送没送到 (#661): 只给发消息的人; "做 #N" 走派活, 进度看进度卡, 这里不给。 */
async function mentionDeliveries(c: ReqCtx): Promise<Response> {
  const channel = decodeURIComponent(c.params[0] ?? "");
  const items = await deliveriesOf(c, channel, readerOf(c, channel), Number(c.params[1]));
  return json({ items } satisfies MentionDeliveries);
}

/** 一次问多条 (切点同单条): 问不到的 seq 不给, 不让一条坏的拖垮整批。 */
async function mentionDeliveriesAt(c: ReqCtx): Promise<Response> {
  const channel = decodeURIComponent(c.params[0] ?? "");
  const uid = readerOf(c, channel);
  const seqs = [...new Set((c.url.searchParams.get(MENTION_STATUS_SEQS_Q) ?? "").split(",").map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))];
  if (!seqs.length || seqs.length > MENTION_STATUS_BATCH_MAX) throw bad(`seqs 要 1 到 ${MENTION_STATUS_BATCH_MAX} 个正整数, 逗号分隔`);
  const at: MentionDeliveriesAt["at"] = {};
  for (const seq of seqs) {
    const items = await deliveriesOf(c, channel, uid, seq).catch((e: unknown) => (e instanceof ApiFail ? null : Promise.reject(e)));
    if (items) at[seq] = items;
  }
  return json({ at } satisfies MentionDeliveriesAt);
}

async function deliveriesOf(c: ReqCtx, channel: string, uid: string, seq: number): Promise<MentionDelivery[]> {
  const ev = Number.isSafeInteger(seq) ? await c.core.store.bySeq(seq) : null;
  if (!ev || groupOf(ev) !== channel) throw new ApiFail(404, CODE_NOT_FOUND, "消息不存在");
  if (senderUid(c.core, ev) !== uid) throw new ApiFail(403, CODE_FORBIDDEN, ERR_FORBIDDEN);
  // 外接令牌按令牌 id 问; 定时巡群 (#752) 带着 agent: 前缀问, core 按处理游标答
  const ids = parseDispatch(eventText(ev)) ? [] : [...new Set((ev.mentions ?? []).flatMap((m) => (m.startsWith(CTX_MENTION_PREFIX) ? [m.slice(CTX_MENTION_PREFIX.length)] : m.startsWith(MENTION_AGENT_PREFIX) ? [m] : [])))];
  return Promise.all(ids.map((id) => mentionStatus(c.core, { id, channel, seq, by: uid })));
}

/** 回合卡的完整执行记录 (#712, 切点 agent.turn.record): 群里看得到这条 @ 的人才能问; 接入人与能 @ 它的群成员可看, 其余 403。 */
async function turnRecordOf(c: ReqCtx): Promise<Response> {
  const channel = decodeURIComponent(c.params[0] ?? "");
  const uid = readerOf(c, channel);
  const seq = Number(c.params[1]);
  const b = Number.isSafeInteger(seq) ? c.core.ctx.store.bridgeAt(channel, seq) : null;
  const g = b && c.core.ctx.store.grant(b.gid);
  if (!b || !g) throw new ApiFail(404, CODE_NOT_FOUND, "这一回合没有执行记录");
  // 替换 (#2153) 之前的回合在旧账号的旧对话里: 按回合开始时刻取那一侧; only=link 只要打开对话的链接, 不拉网关消息
  const side = turnSide(g, b.at, channel);
  const session = side.session ?? c.core.ctx.store.session(g.id, channel);
  const only = c.url.searchParams.get(TURN_RECORD_ONLY_Q) === TURN_RECORD_ONLY_LINK;
  const out = await turnRecord(c.core, { grant: side.grant, channel, seq, by: uid, mid: b.mid, allowed: uid === g.uid || ctxMentionAllows(g, uid), limit: only ? 0 : TURN_RECORD_LIMIT, ...(session ? { session: { ...session } } : {}) });
  if (out.denied) throw new ApiFail(403, CODE_FORBIDDEN, TURN_RECORD_DENIED);
  const u = c.core.users.get(g.uid);
  // 真对话的链接只给接入人 (#2153): 切面给了也在这里再挡一次, 别人拿不到任何网关账号 id
  const link = uid === g.uid && out.link ? { link: out.link } : {};
  if (only) return json({ agent: await botName(c.core, g, channel), owner: u ? u.display || u.name : "", items: [], ...link } satisfies TurnRecord);
  // 这一回合里读别的群 (#723) 并进记录, 按时间排
  const end = b.state === "replied" || b.state === "failed" ? b.done : Date.now();
  const reads = (await c.core.ctx.readLog.reads(g.id, channel, b.at, end)).map((r): TurnRecordItem => {
    const name = c.core.chats.chat(r.room)?.title || r.room;
    return { id: `read:${r.at}:${r.room}`, role: "assistant", at: r.at, mine: true, text: r.denied ? `想读群「${name}」被拦: ${r.denied}` : `读了群「${name}」 (${r.what})`, steps: [{ name: READ_STEP, status: r.denied ? "error" : "done", summary: name }] };
  });
  const items = [...(out.items ?? []), ...reads].sort((a, z) => a.at - z.at);
  return json({ agent: await botName(c.core, g, channel), owner: u ? u.display || u.name : "", items, ...(out.note && !reads.length ? { note: out.note } : {}), ...link } satisfies TurnRecord);
}

// 只改这几项时按切点 agent.grant.profile 放行 (core 只有创建者), 其余项只有颁发人
const PROFILE_KEYS = new Set(["name", "avatar"]);

/** 改名 (#757): 校验同接入弹窗, 只在它读的群里判重名; 只改大小写不判重名。 */
function renamed(core: Core, g: CtxGrant, v: unknown): string {
  const name = typeof v === "string" ? v.trim() : "";
  const same = agentNameKey(name) === agentNameKey(g.name);
  const err = agentNameError(name, same ? [] : ctxRooms(core, g).flatMap((ch) => roomNames(core, ch)));
  if (err === AGENT_NAME_TAKEN) throw new ApiFail(409, CODE_CONFLICT, err);
  if (err) throw bad(err);
  return name;
}

/** 在线改权限 (#882): 校验同颁发 (CTX_PERMS, kind 允许集), 过切点 agent.grant.scope; 切点收掉了要的就拒, 不悄悄降成别的。 */
async function permsArg(core: Core, g: CtxGrant, v: unknown): Promise<CtxPerm[]> {
  const asked = Array.isArray(v) && v.every((x) => typeof x === "string") ? CTX_PERMS.filter((p) => (v as string[]).includes(p)) : [];
  if (!asked.length || asked.length !== (v as string[]).length || !kindPermsOk(core, g.uid, g.kind, asked)) throw bad(ERR_CTX_PERMS);
  const out = await grantScope(core, { uid: g.uid, kind: g.kind, ...(g.product ? { product: g.product } : {}), perms: asked, ...(g.mention ? { mention: g.mention } : {}), workspace: g.workspace === true, ...(g.target ? { target: g.target } : {}) });
  if (asked.some((p) => !out.perms.includes(p))) throw bad(ERR_CTX_PERMS_NARROWED);
  return asked;
}

const samePerms = (a: readonly CtxPerm[], b: readonly CtxPerm[]) => a.length === b.length && a.every((p) => b.includes(p));
const sameScope = (a: CtxScope, b: CtxScope) => JSON.stringify(a) === JSON.stringify(b);

/** 在线改范围 (#1212): 形状同颁发, 放不放行在切点 agent.grant.reconfigure; 新范围多出来的群里有同名 Agent 就 409, 同改名。 */
async function scopeChange(core: Core, g: CtxGrant, by: string, v: unknown): Promise<CtxScope | null> {
  const scope = scopeArg(v);
  if (sameScope(scope, g.scope)) return null;
  const ok = await grantReconfigure(core, { grant: g, by, scope });
  if (!ok.allow) throw new ApiFail(403, CODE_FORBIDDEN, ok.reason ?? ERR_FORBIDDEN);
  const old = new Set(ctxRooms(core, g));
  const added = ctxRooms(core, { uid: g.uid, scope }).filter((ch) => !old.has(ch));
  if (agentNameError(g.name, added.flatMap((ch) => roomNames(core, ch))) === AGENT_NAME_TAKEN) throw new ApiFail(409, CODE_CONFLICT, AGENT_NAME_TAKEN);
  return scope;
}

async function patchGrant(c: ReqCtx): Promise<Response> {
  const uid = uidOf(c);
  const g = c.core.ctx.store.grant(idParam(c));
  const p = g ? await body(c) : {};
  const profileOnly = Object.keys(p).every((k) => PROFILE_KEYS.has(k));
  const allowed = g && (g.uid === uid || (profileOnly && (await grantProfile(c.core, { grant: g, by: uid })).editable));
  if (!g || !allowed) throw new ApiFail(404, CODE_NOT_FOUND, "外接令牌不存在");
  return json({ grant: await applyGrantPatch(c.core, g, uid, p) });
}

/** 改一把接入并落库 (账号会话与接入人令牌 #1241 共用): 原地改不换密钥, 名字或范围变了让相关群重读在读名单。 */
export async function applyGrantPatch(core: Core, g: CtxGrant, uid: string, p: Record<string, unknown>): Promise<CtxGrant> {
  const next: CtxGrant = { ...g };
  if ("name" in p) next.name = renamed(core, g, p.name);
  if ("mention" in p) next.mention = mentionArg(core, p.mention);
  // #1488: root 全给 (以后新增的自动包含), 先按授权人能给的全部过一遍权限检查; 关掉时保留当前权限, 不冲掉
  if ("root" in p) {
    if (typeof p.root !== "boolean") throw bad("root 要是布尔值");
    if (p.root && !g.root) {
      const perms = await permsArg(core, g, agentRootPerms(g));
      const ok = await grantReconfigure(core, { grant: g, by: uid, perms });
      if (!ok.allow) throw new ApiFail(403, CODE_FORBIDDEN, ok.reason ?? ERR_FORBIDDEN);
      next.root = true;
      if (!samePerms(perms, g.perms)) next.permsLog = [...(g.permsLog ?? []), { by: uid, at: Date.now(), from: g.perms, to: perms }].slice(-CTX_PERMS_LOG_MAX);
      next.perms = perms;
    } else if (!p.root) delete next.root;
  }
  // #882: 原地改, 不换密钥; 令牌每次请求从库里读, 下一次请求就按新权限; 有变化才记审计; root 开着时权限由 root 决定, 不收 perms
  if ("perms" in p && next.root) throw bad("root 开着时权限由 root 决定, 要微调先关掉 root");
  if ("perms" in p) {
    const perms = await permsArg(core, g, p.perms);
    const ok = await grantReconfigure(core, { grant: g, by: uid, perms });
    if (!ok.allow) throw new ApiFail(403, CODE_FORBIDDEN, ok.reason ?? ERR_FORBIDDEN);
    if (!samePerms(perms, g.perms)) {
      next.perms = perms;
      next.permsLog = [...(next.permsLog ?? []), { by: uid, at: Date.now(), from: g.perms, to: perms }].slice(-CTX_PERMS_LOG_MAX);
    }
  }
  // #1212: 原地改范围, 不换密钥; 新旧范围的群都重读在读名单 (见下)
  const scope = "scope" in p ? await scopeChange(core, g, uid, p.scope) : null;
  if (scope) next.scope = scope;
  // #641: 只收布尔; 缺省按开, 不想存 true
  if ("archive" in p) {
    if (typeof p.archive !== "boolean") throw bad("archive 要是布尔值");
    if (p.archive) delete next.archive;
    else next.archive = false;
  }
  // #710: 同上, 只存 false
  if ("feed" in p) {
    if (typeof p.feed !== "boolean") throw bad("feed 要是布尔值");
    if (p.feed) delete next.feed;
    else next.feed = false;
  }
  // #640: null 清掉, 回到同名匹配
  if ("target" in p) {
    const target = await checkTarget(core, uid, g.kind, p.target);
    if (target) next.target = target;
    else if (p.target === null) next.target = null;
    else delete next.target;
  }
  // #711: 接入人换头像, 先上传拿 id; null 去掉回到产品品牌
  if ("avatar" in p) {
    if (p.avatar === null) delete next.avatar;
    else if (typeof p.avatar === "string" && core.chats.avatar(p.avatar)) next.avatar = p.avatar;
    else throw bad(ERR_AVATAR_MISSING);
  }
  core.ctx.store.update(next);
  // 头像或名字变了让看得到它的群重读在读名单, 两端各处跟着换
  if (next.avatar !== g.avatar || next.name !== g.name || scope) for (const ch of new Set([...ctxRooms(core, g), ...ctxRooms(core, next)])) syncChat(core, ch, { bots: true });
  return next;
}

/** 刷新时补回进行中的回合卡 (#22166, GET /chats/{channel}/turns, 切点 agent.turn.replay); 看得到这个群的人才给。 */
async function chatTurns(c: ReqCtx): Promise<Response> {
  const channel = decodeURIComponent(c.params[0] ?? "");
  const uid = readerOf(c, channel);
  return json({ turns: (await replayTurns(c.core, uid, channel)).filter((t) => t.ev.channel === channel) } satisfies ChatTurns);
}

export const CTX_MENTION_ROUTES: Route[] = [route(GET, PATH_CHAT_TURNS, ROOM, chatTurns), route(GET, PATH_CHAT_CTX, ROOM, chatBots), route(GET, PATH_CHAT_MENTION_STATUS, ROOM, mentionDeliveries), route(GET, PATH_CHAT_MENTION_STATUSES, ROOM, mentionDeliveriesAt), route(GET, PATH_CHAT_TURN_RECORD, ROOM, turnRecordOf), route(PATCH, PATH_CTX_GRANT, ROOM, patchGrant)];

// 同一轮里 (一次派活, 报到, 收回) 改到的令牌攒到微任务末尾一起推, 一个群只算一次
const due = new WeakMap<Core, CtxGrant[]>();

/**
 * 本群在读变了 (#1913): 给在线 (前台) 且看得到这个群的人各推一份自己视图的在读 (同 GET chats/{群}/ctx),
 * 端上就地换, 不再等帧后整份重读。只在本来就在跑的入口里推, 不新开请求与定时; 推送出错不影响这次改令牌。
 */
export function pushBots(core: Core, grants: readonly CtxGrant[], dep: BotsDeps = DEPS): void {
  const pending = due.get(core);
  if (pending) return void pending.push(...grants);
  const list = [...grants];
  due.set(core, list);
  queueMicrotask(() => {
    due.delete(core);
    void flush(core, list, dep).catch((e: unknown) => console.error("推送本群在读失败:", e));
  });
}

type BotsDeps = { rooms: (core: Core, g: CtxGrant) => string[]; view: typeof botsView; sees: (core: Core, channel: string) => boolean };
const DEPS: BotsDeps = { rooms: ctxRooms, view: botsView, sees: ownerSeesRoom };

async function flush(core: Core, grants: readonly CtxGrant[], dep: BotsDeps): Promise<void> {
  const owner = core.users.ownerId();
  const online = core.sockets.onlineUids?.(owner);
  if (!online?.size) return;
  for (const channel of new Set(grants.flatMap((g) => dep.rooms(core, g)))) {
    const meta = core.chats.chat(channel);
    if (!meta || meta.deleted) continue;
    const members = new Set(core.rooms.members(channel).map((m) => m.member));
    for (const uid of online) {
      if (uid === owner ? !dep.sees(core, channel) : !members.has(uid)) continue;
      core.sockets.toUser(uid, owner, { t: CTX_BOTS_FRAME, channel, view: await dep.view(core, channel, uid) } satisfies CtxBotsFrame);
    }
  }
}
