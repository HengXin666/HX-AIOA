import { API_V1, MAX_ID_LENGTH } from "./constants";
import type { ChatMeta } from "./chat";
import type { Envelope } from "./event";

// @ 提醒 (#131): 账号 id, "agent:<keyId>" 或 "all"; 被 @ 的人即使群免打扰也提醒, 由客户端判断
export const MENTION_ALL = "all";
export const MENTION_AGENT_PREFIX = "agent:";
export const MAX_MENTIONS = 50;

// 合并转发 (#132): 发送时带原消息 seq, 服务端生成卡片; 详情用批量接口按 refs 取
export type BundleRequest = { from: string; seqs: number[] };
export type BundleHead = { src: string; text: string };
export type BundleInfo = { from: string; count: number; refs: number[]; head: BundleHead[] };
export const MAX_BUNDLE = 100;
export const BUNDLE_HEAD = 4;
export const BUNDLE_HEAD_TEXT = 60;
export const BUNDLE_TEXT_PREFIX = "[聊天记录]";
export const PATH_EVENTS_BY_SEQS = `${API_V1}/events/seq`;
export const QUERY_SEQS = "seqs";
// ?via=<卡片 seq>: 能读到这张卡片的人就能读它 refs 里的消息; 卡片里套的卡片用 via=外层,内层, 最多 BUNDLE_VIA_DEPTH 层
export const QUERY_VIA = "via";
export const BUNDLE_VIA_DEPTH = 2;
export type EventsBySeqs = { events: Envelope[] };

// 单聊 (#133): 群名由双方账号 id 字典序拼成, 两人都是普通成员
export const DM_PREFIX = "dm:";
export const PATH_DMS = `${API_V1}/dms`;
export type DmRequest = { peer: string };
export type DmCreated = { chat: ChatMeta };
export const MAX_NOTICE_LENGTH = 500;

export function dmChannel(a: string, b: string): string {
  return a < b ? `${DM_PREFIX}${a}:${b}` : `${DM_PREFIX}${b}:${a}`;
}

/** 单聊的双方; 不是单聊返回 null。 */
export function dmPeers(channel: string): [string, string] | null {
  if (!channel.startsWith(DM_PREFIX)) return null;
  const [a, b, ...rest] = channel.slice(DM_PREFIX.length).split(":");
  return a && b && !rest.length ? [a, b] : null;
}

// 账号自己的通知群 (#200, 如子号的云 Agent 群): 只有这个账号是成员; 和别人之间的单聊一样, 不进主人的群列表与推送
export const SELF_PREFIX = "self:";
export const selfChannel = (uid: string, name: string): string => `${SELF_PREFIX}${uid}:${name}`;

/** 通知群属于哪个账号; 不是返回 null。 */
export function selfOwnerOf(channel: string): string | null {
  if (!channel.startsWith(SELF_PREFIX)) return null;
  const rest = channel.slice(SELF_PREFIX.length);
  const i = rest.indexOf(":");
  return i > 0 && i < rest.length - 1 ? rest.slice(0, i) : null;
}

const isSeq = (s: unknown): s is number => Number.isSafeInteger(s) && (s as number) > 0;

export function parseMentions(v: unknown): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = [...new Set(v.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= MAX_ID_LENGTH))].slice(0, MAX_MENTIONS);
  return out.length ? out : undefined;
}

export function parseBundle(v: unknown): BundleRequest | undefined {
  if (typeof v !== "object" || v === null) return undefined;
  const { from, seqs } = v as Record<string, unknown>;
  if (typeof from !== "string" || !Array.isArray(seqs) || !seqs.length || seqs.length > MAX_BUNDLE || !seqs.every(isSeq)) return undefined;
  return { from: from.slice(0, MAX_ID_LENGTH), seqs: [...new Set(seqs)] };
}

/** ?seqs=1,2,3: 最多 MAX_BUNDLE 个正整数, 不合法返回 null。 */
export function parseSeqList(raw: string | null): number[] | null {
  const list = (raw ?? "").split(",").filter(Boolean).map(Number);
  return list.length && list.length <= MAX_BUNDLE && list.every(isSeq) ? [...new Set(list)] : null;
}

// Agent 活跃与已读 (#129): 活跃只在内存, 推帧给主人, 最多每 30 分钟落库一次; 已读只推给本人的设备
export type AgentActiveFrame = { t: "agent_active"; channel: string; keyId: string; active: number };
export type ChatReadFrame = { t: "chat_read"; channel: string; read: number };
export const AGENT_ACTIVE_FLUSH_MS = 30 * 60_000;

// 聚合卡片 (#685): 一张卡片按顺序装多段内容 (正文, 折叠的操作, 图片与文件, 提示), 同一个去重键原地更新;
// 只由服务端填写 (插件经 ctx.notify 的 card 给, 宿主用 parseMsgCard 校验), 通知与列表仍用 text 摘要
export const MSG_CARD_STATES = ["going", "done", "error"] as const;
export type MsgCardState = (typeof MSG_CARD_STATES)[number];
export const MSG_CARD_STEP_STATUSES = ["running", "done", "error"] as const;
export type MsgCardStep = { name: string; status: (typeof MSG_CARD_STEP_STATUSES)[number]; summary?: string };
// url: 别处能直接打开的 http(s), 或以 "/" 开头的 Hub 地址 (两端带登录凭据取); 没有地址只画名字
export type MsgCardMedia = { kind: "image" | "file"; name?: string; url?: string; mime?: string; size?: number };
export type MsgCardPart =
  | { type: "markdown"; text: string }
  | { type: "steps"; steps: MsgCardStep[] }
  | { type: "media"; media: MsgCardMedia[] }
  | { type: "note"; tone: "info" | "danger"; text: string };
// 一段对话 (#861): 我发的那条 (user) 与 Agent 的每条回复 (assistant) 各一段, 带发送者与时间; 旧卡片没有 segs, 照 parts 画
export const MSG_CARD_ROLES = ["user", "assistant"] as const;
export type MsgCardWho = { id?: string; name: string };
export type MsgCardSeg = { id: string; role: (typeof MSG_CARD_ROLES)[number]; who?: MsgCardWho; at?: number; parts: MsgCardPart[] };
export type MsgCard = { state: MsgCardState; parts: MsgCardPart[]; segs?: MsgCardSeg[] };
export const MAX_CARD_PARTS = 40;
export const MAX_CARD_SEGS = 40;
export const MAX_CARD_ITEMS = 50;
export const MAX_CARD_TEXT = 8000;
export const MAX_CARD_SHORT = 300;
export const MAX_CARD_BYTES = 64 * 1024;
const CARD_URL = /^(https?:\/\/|\/(?!\/))/i;
const CARD_URL_MAX = 2000;

const obj = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const short = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim().slice(0, MAX_CARD_SHORT) : undefined);
const among = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === "string" && (list as readonly string[]).includes(v);

function cardMedia(v: unknown): MsgCardMedia | null {
  const m = obj(v);
  if (!m) return null;
  const url = typeof m.url === "string" && m.url.length <= CARD_URL_MAX && CARD_URL.test(m.url) ? m.url : undefined;
  const name = short(m.name);
  if (!url && !name) return null;
  const mime = short(m.mime);
  const size = typeof m.size === "number" && Number.isFinite(m.size) && m.size >= 0 ? m.size : undefined;
  return { kind: m.kind === "image" ? "image" : "file", ...(name ? { name } : {}), ...(url ? { url } : {}), ...(mime ? { mime } : {}), ...(size === undefined ? {} : { size }) };
}

function cardPart(v: unknown): MsgCardPart | null {
  const p = obj(v);
  if (!p) return null;
  if (p.type === "markdown") return typeof p.text === "string" && p.text.trim() ? { type: "markdown", text: p.text.slice(0, MAX_CARD_TEXT) } : null;
  if (p.type === "note") return short(p.text) ? { type: "note", tone: p.tone === "danger" ? "danger" : "info", text: short(p.text)! } : null;
  const list = Array.isArray(p.steps) ? p.steps : Array.isArray(p.media) ? p.media : [];
  if (p.type === "steps") {
    const steps = list.slice(0, MAX_CARD_ITEMS).flatMap((raw): MsgCardStep[] => {
      const s = obj(raw);
      const name = short(s?.name);
      if (!s || !name) return [];
      const summary = short(s.summary);
      return [{ name, status: among(MSG_CARD_STEP_STATUSES, s.status) ? s.status : "done", ...(summary ? { summary } : {}) }];
    });
    return steps.length ? { type: "steps", steps } : null;
  }
  if (p.type === "media") {
    const media = list.slice(0, MAX_CARD_ITEMS).map(cardMedia).filter((m): m is MsgCardMedia => m !== null);
    return media.length ? { type: "media", media } : null;
  }
  return null;
}

const cardParts = (v: unknown[]): MsgCardPart[] => v.slice(0, MAX_CARD_PARTS).map(cardPart).filter((p): p is MsgCardPart => p !== null);

function cardSeg(v: unknown): MsgCardSeg | null {
  const s = obj(v);
  const id = short(s?.id);
  if (!s || !id || !among(MSG_CARD_ROLES, s.role) || !Array.isArray(s.parts)) return null;
  const w = obj(s.who);
  const name = short(w?.name);
  const wid = short(w?.id);
  const at = typeof s.at === "number" && Number.isFinite(s.at) ? s.at : undefined;
  return { id, role: s.role, ...(name ? { who: { ...(wid ? { id: wid } : {}), name } } : {}), ...(at === undefined ? {} : { at }), parts: cardParts(s.parts) };
}

/** 校验聚合卡片: 认不出的部件丢掉, 超长截断; 形状不对或整张超过 64KB 返回原因。 */
export function parseMsgCard(v: unknown): MsgCard | string {
  const c = obj(v);
  if (!c || !among(MSG_CARD_STATES, c.state) || !Array.isArray(c.parts)) return "card 要是 { state, parts }";
  const segs = Array.isArray(c.segs) ? c.segs.slice(0, MAX_CARD_SEGS).map(cardSeg).filter((x): x is MsgCardSeg => x !== null) : undefined;
  const card: MsgCard = { state: c.state, parts: cardParts(c.parts), ...(segs?.length ? { segs } : {}) };
  return JSON.stringify(card).length > MAX_CARD_BYTES ? "card 过大 (上限 64KB)" : card;
}
