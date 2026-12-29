import { dropTopicGrants } from "./ctx/topic-release";
import {
  evCursor,
  AGENT_NAME_EMPTY,
  AGENT_NAME_TAKEN,
  FEED_READ_SCOPE,
  agentBaseName,
  agentNameError,
  agentNameKey,
  defaultAgentName,
  KEY_PREFIX,
  MAX_AGENT_READS,
  MAX_AVATAR_BYTES,
  MAX_AVATAR_GIF_BYTES,
  isGif,
  MAX_CHAT_AGENTS,
  MAX_ID_LENGTH,
  PATH_AVATAR,
  PATH_AVATARS,
  PATH_CHAT_AGENT,
  PATH_CHAT_AGENT_PROMPT,
  PATH_CHAT_AGENT_ROTATE,
  PATH_CHAT_AGENTS,
  PATH_CHAT_MESSAGES,
  PATH_EVENT_BY_SEQ,
  PATH_FAVORITE,
  PATH_FAVORITES,
  QUERY_BEFORE,
  QUERY_SLIM,
  QUERY_STREAM,
  QUERY_LIMIT,
  QUERY_SINCE,
  QUERY_UNREAD_AFTER,
  UNREAD_COUNT_MAX,
  globMatch,
  AGENT_MODES,
  CLOUD_PRODUCTS,
  isFamilyProduct,
  type CloudProduct,
  type CtxGrantTarget,
  type AgentJob,
  agentSetupLine,
  agentSetupUrl,
  type AgentMode,
  MAX_AGENT_TASK,
  type ChatAgent,
  ctxRoomKey,
  type ChatCleared,
  type ChatMeta,
  type ChatPage,
  type Envelope,
  type OnboardResult,
  type Scope,
  ICON_MAX_BYTES,
  SHA256_RE,
  parsePluginAvatarId,
} from "@hx-aioa/protocol";
import { serveAsset } from "./plugins/api-asset";
import { dropAgentAlias } from "./agent-name";
import { mintSecret, type Minted } from "./auth";
import type { SetupPlugin } from "./agent-prompt";
import { setupFor } from "./agent-prompt";
import { guideFor, withGuidePending } from "./agent-sync";
import { CODE_CONFLICT, CODE_FORBIDDEN, CODE_NOT_FOUND, DELETE, ERR_FORBIDDEN, ERR_NO_RESOURCE, GET, HISTORY_DEFAULT_LIMIT, HISTORY_MAX_LIMIT, PATCH, POST, PUT } from "./constants";
import { type Core, OWNER, type Principal, ROOM, type ReqCtx, type Route, route } from "./core";
import { ownerSeesRoom } from "./perm";
import { authorOf, closedRoom, roleIn, seenRoom } from "./room-access";
import { notePoll } from "./api-presence";
import { ApiFail, clampInt, etagged, etaggedAsync, fail, json, readJson } from "./http";
import { roomNames } from "./ctx/mention";
import { checkTarget } from "./ctx/access";
import { deliverConnect, deliverFail } from "./ctx/grant-points";
import { uidOf } from "./projects/access";
import { syncChat, syncFavorites } from "./chat-sync";
import { groupOf } from "./store";

// 读反馈 (#678) 与推送分开授权, 群里接入的 Agent 默认都给
const AGENT_SCOPES: Scope[] = ["messages:send", "events:write", FEED_READ_SCOPE];
const READ_SCOPE: Scope = "events:read";
const AVATAR_ID_HEX = 24;
const IMMUTABLE = "public, max-age=31536000, immutable";
const IMAGE_PREFIX = "image/";
const SVG_MIME = "image/svg+xml";
const GIF_MIME = "image/gif";

const LOCAL_HOSTS = ["localhost", "127.0.0.1"];
// 线上一律给 https 地址, 本地调试保持原样
export const baseOf = (u: URL) => (LOCAL_HOSTS.includes(u.hostname) ? u.origin : `https://${u.host}`);
const param = (c: ReqCtx, i: number) => decodeURIComponent(c.params[i] ?? "");
const notFound = () => fail(404, ERR_NO_RESOURCE, CODE_NOT_FOUND);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function canRead(core: Core, who: Principal, channel: string): boolean {
  // 主人读得到的就是它群列表里的群: 别的账号自己的通知群与别人之间的单聊不给 (#481)
  if (who.owner) return ownerSeesRoom(core, channel);
  // 看得到项目就能读它的群, 不必先加入 (#259)
  if (who.member) return roleIn(core, who, channel) !== null || core.projects.canSeeChat(who.member.user.id, channel);
  return who.key.scopes.includes(READ_SCOPE) && who.key.channels.some((p) => globMatch(p, channel));
}

/** 读不读得到归在 grp 的事件; null 是不归群的 (指标等), 只有主人读得到。 */
export const canReadIn = (core: Core, who: Principal, grp: string | null): boolean => (who.owner ? ownerSeesRoom(core, grp ?? "") : !!grp && canRead(core, who, grp));

/** 按 seq / id 拿到的事件读不读得到: 每个按 seq / id 取事件的入口都先过它, 读不到的当不存在 (#485)。 */
export const canReadEv = (core: Core, who: Principal, ev: Envelope): boolean => canReadIn(core, who, groupOf(ev));

// 去掉 HTML 卡片, 只留长度, 其余原样
function slimmed(ev: Envelope): Envelope {
  const d = ev.data as Record<string, unknown> | undefined;
  if (typeof d?.html !== "string") return ev;
  const { html, ...rest } = d;
  return { ...ev, data: { ...rest, htmlBytes: html.length } } as unknown as Envelope;
}

async function chatMessages(c: ReqCtx): Promise<Response> {
  const channel = param(c, 0);
  if (!canRead(c.core, c.who, channel)) return fail(403, ERR_FORBIDDEN, CODE_FORBIDDEN);
  const slim = c.url.searchParams.get(QUERY_SLIM) === "1";
  const out = (list: Envelope[]) => (slim ? list.map(slimmed) : list);
  const limit = clampInt(c.url.searchParams.get(QUERY_LIMIT), HISTORY_DEFAULT_LIMIT, HISTORY_MAX_LIMIT);
  // before: 向前翻页, 群键与客户端一致 (没写 channel 的按来源名, 本机发出的归备忘)
  const before = c.url.searchParams.get(QUERY_BEFORE);
  if (before !== null) {
    const bound = clampInt(before, 1, Number.MAX_SAFE_INTEGER);
    // stream=1: 只要群流, 走 ev_stream, 一页 limit 条都是群里能看到的 (#1326); 不带照旧 (Agent 统计页, hxaioa history 要议题内消息)
    const stream = c.url.searchParams.get(QUERY_STREAM) === "1";
    const messages = await c.core.store.groupBefore(channel, bound, limit, stream);
    const page: ChatPage = { messages: out(messages), head: await c.core.store.head() };
    const after = c.url.searchParams.get(QUERY_UNREAD_AFTER);
    if (after !== null) page.unreadBefore = await c.core.store.unreadBetween(channel, clampInt(after, 0, Number.MAX_SAFE_INTEGER), messages[0]?.seq ?? bound, authorOf(c.core, c.who) ?? "", UNREAD_COUNT_MAX, stream);
    return json(page);
  }
  const since = clampInt(c.url.searchParams.get(QUERY_SINCE), 0, Number.MAX_SAFE_INTEGER);
  notePoll(c.core, c.who, channel);
  // 游标增量 (#1463): 带上原地落定过的, head 按 evCursor
  const messages = await c.core.store.inChannelSince(channel, since, limit);
  const last = messages.at(-1);
  return json({ messages: out(messages), head: last ? evCursor(last) : since });
}

// 清空聊天记录: 删服务端存档 (连同清空点之前开的议题), 并把位置记进群资料, 各端据此删本地
async function clearChat(c: ReqCtx): Promise<Response> {
  const channel = param(c, 0);
  if (!channel || channel.length > MAX_ID_LENGTH) return fail(400, "群名不合法");
  const head = await c.core.store.head();
  const before = clampInt(c.url.searchParams.get(QUERY_BEFORE), head + 1, head + 1);
  const deleted = await c.core.store.clearGroup(channel, before);
  c.core.ctx?.stream?.dirty("room", { room: channel }); // 读副本 (#1794): 清空的消息从页里没了
  c.core.chats.topics.dropRoom(channel, before);
  c.core.chats.bindings.dropRoom(channel, before);
  await dropTopicGrants(c.core, channel);
  await c.core.files.dropGroup(channel);
  const meta = c.core.chats.patchChat(channel, {});
  const cleared = Math.max(meta.cleared ?? 0, before - 1);
  c.core.chats.replaceChat({ ...meta, cleared });
  syncChat(c.core, channel);
  // 插件里按群存的派生数据 (如邮件索引) 由插件订阅 core.chat.cleared 自己对账
  c.core.l2a.publish?.(c.core.users.ownerId(), "core.chat.cleared", { channel, before });
  return json({ deleted, cleared } satisfies ChatCleared);
}

type AgentInput = { name: string; reads: string[]; job?: AgentJob; autoMajor?: boolean; feed?: boolean; mode?: AgentMode; product?: CloudProduct };
// 只在新建时生效; 旧客户端 PATCH 时还会带, 收下但不改, 绝不 400 (#585)
const CREATE_ONLY_FIELDS = ["task", "interval", "mode", "product", "target"] as const;

function parseAgent(raw: unknown, partial: boolean): Partial<AgentInput> | string {
  if (!isObj(raw)) return "需要 JSON 对象";
  const out: Partial<AgentInput> = {};
  // 长度与重名在新建 / 真改名时才判, 旧客户端保存时带着原名 (#586)
  if (raw.name !== undefined) {
    if (typeof raw.name !== "string" || !raw.name.trim()) return AGENT_NAME_EMPTY;
    out.name = raw.name.trim();
  }
  if (raw.reads !== undefined) {
    if (!Array.isArray(raw.reads) || raw.reads.length > MAX_AGENT_READS || !raw.reads.every((x) => typeof x === "string" && x)) return "reads 必须是群名数组";
    out.reads = [...new Set(raw.reads as string[])];
  }
  // 接入向导第二步: 任务只进这次的接入语; interval 是旧客户端带的, 定时改由 skill 自适应 (#161), 不再解析 (#585)
  const task = typeof raw.task === "string" && raw.task.trim() ? raw.task.trim().slice(0, MAX_AGENT_TASK) : undefined;
  if (task) out.job = { task };
  if (typeof raw.autoMajor === "boolean") out.autoMajor = raw.autoMajor;
  // 推送按信息流显示 (#710): 同令牌只存 false, 打开即清掉
  if (raw.feed !== undefined) {
    if (typeof raw.feed !== "boolean") return "feed 要是布尔值";
    out.feed = raw.feed ? undefined : false;
  }
  // 接法只在新建时定 (#168), 不写为完整接入; PATCH 里带的一律忽略, 不校验也不报错 (#585)
  if (!partial && raw.mode !== undefined) {
    if (!AGENT_MODES.includes(raw.mode as AgentMode)) return `mode 只能是 ${AGENT_MODES.join(" / ")}`;
    out.mode = raw.mode as AgentMode;
  }
  // 定时巡群是哪个云 Agent 产品 (#571), 只在新建时定
  if (!partial && raw.product !== undefined) {
    if (!isFamilyProduct("cloud", raw.product)) return `product 只能是 ${CLOUD_PRODUCTS.join(" / ")}`;
    out.product = raw.product as CloudProduct;
  }
  return out;
}

function agentOf(meta: ChatMeta | null, keyId: string): ChatAgent {
  const a = meta?.agents?.find((x) => x.keyId === keyId);
  if (!a) throw new ApiFail(404, CODE_NOT_FOUND, ERR_NO_RESOURCE);
  return a;
}

export function saveAgents(core: Core, channel: string, agents: ChatAgent[]): ChatMeta {
  const meta = core.chats.patchChat(channel, {});
  const next = { ...meta, agents };
  core.chats.replaceChat(next);
  // Agent 资料只在主人视图里; 成员看到的只读名单 (#601, 名字 / 来源 / 产品 / 插件) 变了才让成员重拉, 报到与活跃时间不打扰成员
  const same = ctxRoomKey(meta) === ctxRoomKey(next);
  syncChat(core, channel, same ? { ownerOnly: true } : { bots: true });
  return next;
}

// 新 key: 写本群 (来源默认 channel 就是本群), 读 reads 里的群
function issueKey(core: Core, channel: string, a: Pick<ChatAgent, "name" | "sourceId" | "reads">, minted: Minted) {
  const reads = a.reads.filter((r) => r !== channel);
  const scopes = reads.length || a.reads.includes(channel) ? [...AGENT_SCOPES, READ_SCOPE] : [...AGENT_SCOPES];
  return core.registry.addKey({ name: a.name, scopes, channels: [channel, ...reads], sourceId: a.sourceId }, minted);
}

function titleOf(core: Core, channel: string): string {
  return core.chats.chat(channel)?.title || channel;
}

// 插件安装的新建接入: 清单名用户改不了, 与群里 Agent 重名或超长时取不撞的名字 (#598); mint 之后到落库不能有 await (#592)
export async function createAgent(core: Core, channel: string, base: string, reads: string[], plugin?: string): Promise<{ agent: ChatAgent; key: string }> {
  const minted = await mintSecret(KEY_PREFIX);
  return placeAgent(core, channel, minted, defaultAgentName(base, roomNames(core, channel)), reads, plugin);
}

// 新建接入: 来源 + key + 群资料里的一项; 同步落库, 调用方判完重名直接调 (#592)
function placeAgent(core: Core, channel: string, minted: Minted, name: string, reads: string[], plugin?: string, mode?: AgentMode, task?: string, product?: CloudProduct, target?: CtxGrantTarget): { agent: ChatAgent; key: string } {
  const src = core.registry.createSource({ name, type: "agent", channel });
  const draft = { name, sourceId: src.id, reads };
  const { info, key } = issueKey(core, channel, draft, minted);
  src.keyId = info.id;
  core.registry.saveSource(src);
  const agent: ChatAgent = { ...draft, keyId: info.id, created: Date.now(), pending: true, setup: 1, ...(plugin ? { plugin } : {}), ...(mode === "push" ? { mode } : {}), ...(task ? { task } : {}), ...(product ? { product } : {}), ...(target ? { target } : {}) };
  saveAgents(core, channel, [...(core.chats.chat(channel)?.agents ?? []), agent]);
  return { agent, key };
}

export function dropAgent(core: Core, channel: string, keyId: string): void {
  const meta = core.chats.chat(channel);
  const old = agentOf(meta, keyId);
  core.registry.deleteSource(old.sourceId);
  core.registry.deleteKey(old.keyId);
  saveAgents(core, channel, (meta?.agents ?? []).filter((x) => x.keyId !== old.keyId));
}

async function addAgent(c: ReqCtx): Promise<Response> {
  const channel = param(c, 0);
  const closed = closedRoom(channel);
  if (closed) return fail(400, `${closed}接入 Agent`);
  const raw = await readJson(c.req);
  const p = parseAgent(raw, false);
  if (typeof p === "string") return fail(400, p);
  // 选了网关账号 (#693): 先验接法与归属, 颁发后把整段接入语直送过去
  const target = await checkTarget(c.core, uidOf(c), "cloud-poll", isObj(raw) ? raw.target : undefined, p.mode);
  const minted = await mintSecret(KEY_PREFIX);
  // 从这里到落库不能有 await, 否则同名请求并发时都能通过 (#592)
  if ((c.core.chats.chat(channel)?.agents ?? []).length >= MAX_CHAT_AGENTS) return fail(400, `每个群最多 ${MAX_CHAT_AGENTS} 个 Agent`);
  // 接入弹窗预填名称 (#586); 与群里所有 Agent (含别人接入的令牌) 重名回 AGENT_NAME_TAKEN, 没给就用产品名并避开重名
  const room = roomNames(c.core, channel);
  const bad = p.name === undefined ? "" : agentNameError(p.name, room);
  if (bad) return bad === AGENT_NAME_TAKEN ? fail(409, bad, CODE_CONFLICT) : fail(400, bad);
  const name = p.name ?? defaultAgentName(agentBaseName("cloud-poll", p.product), room);
  const { agent, key } = placeAgent(c.core, channel, minted, name, p.reads ?? [], undefined, p.mode, p.job?.task, p.product, target);
  const prompt = setupLine(c, key);
  if (!target) return json({ agent, prompt, key } satisfies OnboardResult);
  return json({ agent: await deliverPoll(c, channel, agent, key, target), prompt, key, delivered: true } satisfies OnboardResult);
}

/** 定时巡群直送 (#693): 整段接入语 (含密钥与任务原话) 经切点 agent.connect.deliver 发到所选账号的新对话; 送不到就删掉刚建的, 不留半条。 */
async function deliverPoll(c: ReqCtx, channel: string, agent: ChatAgent, key: string, target: CtxGrantTarget): Promise<ChatAgent> {
  const text = setupText(c.core, baseOf(c.url), channel, agent, key);
  try {
    const at = await deliverConnect(c.core, { uid: uidOf(c), name: agent.name, target, prompt: text, key: { channel, keyId: agent.keyId } });
    const next: ChatAgent = { ...agent, target: { ...target, ...at }, delivered: Date.now() };
    saveAgents(c.core, channel, (c.core.chats.chat(channel)?.agents ?? []).map((x) => (x.keyId === agent.keyId ? next : x)));
    return next;
  } catch (e) {
    dropAgent(c.core, channel, agent.keyId);
    throw deliverFail(e);
  }
}

// 重新接入: 作废旧 key, 发新 key, 来源与历史消息不变
async function rotateAgent(c: ReqCtx): Promise<Response> {
  const minted = await mintSecret(KEY_PREFIX);
  const channel = param(c, 0);
  const meta = c.core.chats.chat(channel);
  const old = agentOf(meta, param(c, 1));
  c.core.registry.deleteKey(old.keyId);
  const { info, key } = issueKey(c.core, channel, old, minted);
  const src = c.core.registry.source(old.sourceId);
  if (src) c.core.registry.saveSource({ ...src, keyId: info.id });
  const { brief: _b, ...rest } = old;
  const agent: ChatAgent = { ...rest, keyId: info.id, rotated: Date.now(), pending: true, setup: old.setup ?? 1 };
  saveAgents(c.core, channel, (meta?.agents ?? []).map((x) => (x.keyId === old.keyId ? agent : x)));
  if (agent.plugin) {
    // 插件记录跟着换 keyId, 否则卸载时找不到这个 Agent
    const rec = c.core.plugins.get(agent.plugin);
    if (rec?.keyId === old.keyId) c.core.plugins.setInstall({ ...rec, keyId: info.id });
  }
  return json({ agent, prompt: setupLine(c, key), key } satisfies OnboardResult);
}

async function patchAgent(c: ReqCtx): Promise<Response> {
  const channel = param(c, 0);
  const meta = c.core.chats.chat(channel);
  const old = agentOf(meta, param(c, 1));
  const raw = await readJson(c.req);
  const p = parseAgent(raw, true);
  if (typeof p === "string") return fail(400, p);
  const ignored = isObj(raw) ? CREATE_ONLY_FIELDS.filter((k) => k in raw) : [];
  if (ignored.length) console.warn(`PATCH Agent 忽略只在新建时生效的字段: ${ignored.join(", ")}`);
  // 原名原样带回放过, 旧数据里同名或超长的只改群也能存 (#586); 只改大小写仍判长度 (#602), 不判重名
  const n = p.name;
  const bad = n === undefined || n.trim() === old.name.trim() ? "" : agentNameError(n, agentNameKey(n) === agentNameKey(old.name) ? [] : roomNames(c.core, channel, Date.now(), old.keyId));
  if (bad) return bad === AGENT_NAME_TAKEN ? fail(409, bad, CODE_CONFLICT) : fail(400, bad);
  const base = baseOf(c.url);
  const { job: _j, mode: _m, product: _p, ...picked } = p;
  // 大更新自动执行开关作为数据随 X-Aioa-Want 下发, 拨动不改接入版本, 不用重发接入语 (#166)
  // 指令内容变了, 等它下次拉取后重新报到
  const agent = withGuidePending(c.core, base, channel, old, { ...old, ...picked });
  // 读权限变了就改 key 的白名单与 scope, key 本身不变
  const key = c.core.registry.key(old.keyId);
  if (key && p.reads) {
    const reads = agent.reads.filter((r) => r !== channel);
    const scopes = agent.reads.length ? [...AGENT_SCOPES, READ_SCOPE] : [...AGENT_SCOPES];
    c.core.registry.saveKey({ ...key, name: agent.name, channels: [channel, ...reads], scopes });
  }
  const src = c.core.registry.source(old.sourceId);
  if (src && p.name) c.core.registry.saveSource({ ...src, name: p.name });
  saveAgents(c.core, channel, (meta?.agents ?? []).map((x) => (x.keyId === old.keyId ? agent : x)));
  if (p.name && old.sourceId) dropAgentAlias(c.core, old.sourceId, p.name);
  return json({ agent });
}

function removeAgent(c: ReqCtx): Response {
  dropAgent(c.core, param(c, 0), param(c, 1));
  return json({ ok: true });
}

// 一句话接入 (#534): 正文在网页指引里按密钥现算
const setupLine = (c: ReqCtx, key: string) => agentSetupLine(agentSetupUrl(baseOf(c.url), key));

// 接入说明: 给 key 时是网页指引里的新接入, 不给时是更新用 (不含密钥)
// 按 Agent 的接法生成 (#168): 仅推送按群的展示方式给推送格式
export function setupText(core: Core, base: string, channel: string, agent: ChatAgent, key?: string): string {
  const meta = core.chats.chat(channel);
  // 触发语里的群只给人看 (命令行按密钥认群): channel 是建群时的名字, 改名后再写进括号就成了旧名 (#201), 只写当前群名
  const title = meta?.title || channel;
  const o = { title, channel: title, setup: agent.setup ?? 1, auto: agent.autoMajor, mode: agent.mode, view: meta?.view, plugin: setupPlugin(core, agent.plugin), ...(agent.task ? { task: agent.task } : {}) };
  return setupFor(base, { ...o, ...(key ? { key } : {}) }, core.prompts);
}

// 插件 Agent 的接入语用插件自己的名字与任务, 不留给主人填
export function setupPlugin(core: Core, id?: string): SetupPlugin | undefined {
  const rec = id ? core.plugins.get(id) : null;
  return rec ? { name: rec.name, task: core.plugins.job(rec.id)?.task } : undefined;
}

// skill 版 Agent (有接入版本或上报过 skill) 给更新用接入语, 老 Agent 仍给专属指令
async function agentPromptOf(c: ReqCtx): Promise<Response> {
  const channel = param(c, 0);
  await c.core.chats.feed.load(c.core);
  const agent = agentOf(c.core.chats.chat(channel), param(c, 1));
  const prompt = agent.setup || agent.skills ? setupText(c.core, baseOf(c.url), channel, agent) : guideFor(c.core, baseOf(c.url), channel, agent).text;
  return json({ agent, prompt });
}

// 按 key 找到它所在的群和 Agent 资料
export function agentByKey(c: ReqCtx): { channel: string; meta: ChatMeta; agent: ChatAgent } {
  const hit = c.who.owner ? null : c.core.chats.byKey(c.who.key.id);
  if (hit) return { channel: hit.meta.channel, meta: hit.meta, agent: hit.agent };
  throw new ApiFail(403, CODE_FORBIDDEN, "这把密钥不是群里接入的 Agent");
}

function seqParam(c: ReqCtx): number {
  const n = Number.parseInt(param(c, 0), 10);
  if (!Number.isFinite(n) || n <= 0) throw new ApiFail(400, "bad_request", "seq 不合法");
  return n;
}

// 收藏与信息流反馈 (#678) 按账号存: 主人与子号各有各的, Agent key 没有账号
export const ownAccount = (c: ReqCtx): string | undefined => (c.who.owner || c.who.member ? authorOf(c.core, c.who) : undefined);
const forbidden = () => fail(403, ERR_FORBIDDEN, CODE_FORBIDDEN);

async function listFavorites(c: ReqCtx): Promise<Response> {
  const account = ownAccount(c);
  if (!account) return forbidden();
  return etaggedAsync(c.req, c.core.chats.favoritesTag(account, await c.core.store.head()), async () => ({
    favorites: await c.core.chats.favorites(account, async (id, seq, channel) => {
      const ev = (await c.core.store.get(id)) ?? (await c.core.store.bySeq(seq));
      // 退出了的群, 母号看不到的群, 收藏也看不到
      return canReadIn(c.core, c.who, ev ? groupOf(ev) : (channel ?? null)) ? ev : undefined;
    }),
  }));
}

async function putFavorite(c: ReqCtx): Promise<Response> {
  const account = ownAccount(c);
  if (!account) return forbidden();
  const ev = await c.core.store.bySeq(seqParam(c));
  if (!ev) return notFound();
  // 母号看不到的当不存在 (#485), 子号读不到的群 403
  if (!canReadEv(c.core, c.who, ev)) return c.who.owner ? notFound() : forbidden();
  const fav = c.core.chats.addFavorite(account, ev);
  syncFavorites(c.core, [account]);
  return json({ favorite: fav });
}

function deleteFavorite(c: ReqCtx): Response {
  const account = ownAccount(c);
  if (!account) return forbidden();
  const ok = c.core.chats.removeFavorite(account, seqParam(c));
  if (ok) syncFavorites(c.core, [account]);
  return json({ ok });
}

// 主人与子号都能传 (子号设自己的头像); 按内容哈希存, 重复上传不多写
async function putAvatar(c: ReqCtx): Promise<Response> {
  if (!c.who.owner && !c.who.member) return fail(403, ERR_FORBIDDEN, CODE_FORBIDDEN);
  const mime = (c.req.headers.get("Content-Type") ?? "").split(";")[0]?.trim() ?? "";
  if (!mime.startsWith(IMAGE_PREFIX)) return fail(400, "头像必须是图片");
  // SVG 能带脚本, 直接打开链接就是同源 XSS (#142): 一律不收, 客户端先光栅化成 PNG
  if (mime === SVG_MIME) return fail(400, "不收 SVG, 请先转成 PNG");
  const data = await c.req.arrayBuffer();
  // 动图头像 (#2129) 单独上限, 按魔数认, 不信类型头
  const gif = mime === GIF_MIME;
  if (gif && !isGif(new Uint8Array(data))) return fail(400, "不是 GIF 图片");
  const max = gif ? MAX_AVATAR_GIF_BYTES : MAX_AVATAR_BYTES;
  if (!data.byteLength || data.byteLength > max) return fail(400, `头像不能超过 ${max / 1024}KB`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  const id = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, AVATAR_ID_HEX);
  c.core.chats.putAvatar(id, mime, data);
  return json({ id });
}

/** 插件头像包里的一张 (#2123 P4, id pa~<插件>~<文件>): 只给已启用插件索引里登记了 sha256 的图, 经插件图代理拉取核对。 */
async function pluginAvatar(c: ReqCtx, plugin: string, path: string): Promise<Response> {
  if (!c.core.kernel?.get(plugin)) return notFound();
  const l = await c.core.market.located(plugin).catch(() => null);
  const sha = l?.entry.assets?.[path];
  if (!l || !sha || !SHA256_RE.test(sha)) return notFound();
  return serveAsset(l, path, sha, () => c.core.market.asset(l.src, plugin, path, ICON_MAX_BYTES));
}

function getAvatar(c: ReqCtx): Response | Promise<Response> {
  const pa = parsePluginAvatarId(param(c, 0));
  if (pa) return pluginAvatar(c, pa.plugin, pa.path);
  const a = c.core.chats.avatar(param(c, 0));
  if (!a) return notFound();
  // 旧数据里可能有 SVG: 按下载给, 不让浏览器当页面渲染
  const svg = a.mime === SVG_MIME;
  return new Response(a.data, {
    headers: { "Content-Type": svg ? "application/octet-stream" : a.mime, "Cache-Control": IMMUTABLE, "X-Content-Type-Options": "nosniff", ...(svg ? { "Content-Disposition": "attachment" } : {}) },
  });
}

export const CHAT_ROUTES: Route[] = [
  route(GET, PATH_CHAT_MESSAGES, ROOM, chatMessages),
  route(DELETE, PATH_CHAT_MESSAGES, OWNER, seenRoom(clearChat)),
  route(POST, PATH_CHAT_AGENTS, OWNER, seenRoom(addAgent)),
  route(PATCH, PATH_CHAT_AGENT, OWNER, seenRoom(patchAgent)),
  route(DELETE, PATH_CHAT_AGENT, OWNER, seenRoom(removeAgent)),
  route(POST, PATH_CHAT_AGENT_ROTATE, OWNER, seenRoom(rotateAgent)),
  route(GET, PATH_CHAT_AGENT_PROMPT, OWNER, seenRoom(agentPromptOf)),
  route(GET, PATH_FAVORITES, ROOM, listFavorites),
  route(PUT, PATH_FAVORITE, ROOM, putFavorite),
  route(DELETE, PATH_FAVORITE, ROOM, deleteFavorite),
  route(PUT, PATH_AVATARS, ROOM, putAvatar),
  route(GET, PATH_AVATAR, ROOM, getAvatar),
  route(GET, PATH_EVENT_BY_SEQ, OWNER, async (c) => {
    const ev = await c.core.store.bySeq(seqParam(c));
    return ev && canReadEv(c.core, c.who, ev) ? json(ev) : notFound();
  }),
];
