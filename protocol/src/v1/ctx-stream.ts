// 全局消息流 (#1033 片1): 外接令牌一条连接收它可读范围内所有群的新消息, 不再逐群起进程或轮询
// 游标 = 全局消息 seq (单调), 只在客户端存; 批的 cursor 是这次扫到的最后一条 (过滤掉的也算扫过), 下次从它之后续传, 不重不漏
// 积压超过 CTX_STREAM_SCAN 条只补最近的, gap 写明跳过的游标段; 过滤在服务端执行 (切点 ctx.stream.subscribe / ctx.stream.match)
import { API_V1 } from "./constants";
import type { CtxMsgKind } from "./ctx";

export const PATH_CTX_STREAM = `${API_V1}/ctx/stream`;

// 查询参数: room / topic / from / kind 可逗号分隔多个; mention=1 只要 @ 我的
export const CTX_STREAM_Q = {
  cursor: "cursor",
  wait: "wait",
  limit: "limit",
  room: "room",
  topic: "topic",
  from: "from",
  kind: "kind",
  mention: "mention",
} as const;

// 补发最多回看多少条; 超过的标 gap
export const CTX_STREAM_SCAN = 2000;
// 一批最多扫多少条 (长轮询一次回应, WS 一帧)
export const CTX_STREAM_BATCH = 200;
export const CTX_STREAM_DEFAULT_WAIT_S = 25;
export const CTX_STREAM_MAX_WAIT_S = 55;
// 心跳: WS 客户端每 heartbeatS 秒发一次 PING_TEXT, 服务端原样回 PONG_TEXT (不唤醒); 2 个周期没回就当断线
export const CTX_STREAM_HEARTBEAT_S = 30;
// 断线重连退避 (客户端照做): 从 minMs 起每次乘 factor, 封顶 maxMs, 连上后复位; 429 时至少等 Retry-After
export const CTX_STREAM_BACKOFF = {
  minMs: 1000,
  maxMs: 30_000,
  factor: 2,
} as const;
// 每种条件最多几个值, 免得一条订阅拖慢每条消息的判定
export const CTX_STREAM_FILTER_MAX = 50;

export type CtxStreamFilter = {
  rooms?: string[];
  topics?: number[];
  from?: string[];
  kinds?: CtxMsgKind[];
  mentionOnly?: boolean;
};

// 事件契约 (#1033, 片 1/2 共用; 改动先回写 issue): topicId 只在议题里的消息有
export type CtxStreamEvent = {
  cursor: number;
  room: string;
  roomTitle: string;
  topicId?: number;
  seq: number;
  from: string;
  fromName: string;
  text: string;
  mentionsMe: boolean;
  kind: CtxMsgKind;
  ts: number;
  bot?: boolean;
};

// gap: 游标 (from, to] 之间的消息没补发 (积压太多), 要全量就按群用 ctx read 翻
export type CtxStreamGap = { from: number; to: number };
// more: 还没扫到 head, 马上再取一批
export type CtxStreamBatch = {
  events: CtxStreamEvent[];
  cursor: number;
  head: number;
  gap?: CtxStreamGap;
  more?: boolean;
};

// WS 帧: 连上先给 hello (生效的过滤, 心跳), 之后补发批与实时消息都是 ctx_stream; 客户端发来的帧只认 PING_TEXT
export type CtxStreamHello = {
  t: "ctx_stream_hello";
  cursor: number;
  head: number;
  filter: CtxStreamFilter;
  heartbeatS: number;
};
export type CtxStreamFrame = { t: "ctx_stream" } & CtxStreamBatch;

const KINDS: readonly CtxMsgKind[] = ["text", "image", "file", "card", "feed", "mail", "bundle"];
const csv = (v: string | null) =>
  (v ?? "")
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);

/** 查询参数解析成过滤条件; 不合法给错误文本。 */
export function parseCtxStreamFilter(q: URLSearchParams): CtxStreamFilter | string {
  const out: CtxStreamFilter = {};
  const rooms = csv(q.get(CTX_STREAM_Q.room));
  const topics = csv(q.get(CTX_STREAM_Q.topic));
  const from = csv(q.get(CTX_STREAM_Q.from));
  const kinds = csv(q.get(CTX_STREAM_Q.kind));
  if ([rooms, topics, from, kinds].some((l) => l.length > CTX_STREAM_FILTER_MAX)) return `每种条件最多 ${CTX_STREAM_FILTER_MAX} 个`;
  if (topics.some((t) => !/^\d+$/.test(t))) return "topic 要是议题 id (数字)";
  const bad = kinds.find((k) => !KINDS.includes(k as CtxMsgKind));
  if (bad) return `kind 只能是 ${KINDS.join(", ")}`;
  if (rooms.length) out.rooms = rooms;
  if (topics.length) out.topics = topics.map(Number);
  if (from.length) out.from = from;
  if (kinds.length) out.kinds = kinds as CtxMsgKind[];
  const m = q.get(CTX_STREAM_Q.mention);
  if (m === "1" || m === "true") out.mentionOnly = true;
  return out;
}

/** 过滤的默认判定 (切点 ctx.stream.match 的 core:): 每种条件之内任一命中, 条件之间都要满足; from 认账号 id 或显示名。 */
export function ctxStreamMatches(e: CtxStreamEvent, f: CtxStreamFilter): boolean {
  if (f.rooms && !f.rooms.includes(e.room)) return false;
  if (f.topics && (e.topicId === undefined || !f.topics.includes(e.topicId))) return false;
  if (f.from && !f.from.includes(e.from) && !f.from.includes(e.fromName)) return false;
  if (f.kinds && !f.kinds.includes(e.kind)) return false;
  if (f.mentionOnly && !e.mentionsMe) return false;
  return true;
}
