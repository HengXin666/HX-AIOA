// 全局消息流 (#1033 片1): 外接令牌一条连接收它可读范围内所有群的新消息, 不再逐群起进程或轮询
// 游标 = 全局消息 seq (单调), 只在客户端存; 批的 cursor 是这次扫到的最后一条 (过滤掉的也算扫过), 下次从它之后续传, 不重不漏
// 积压超过 CTX_STREAM_SCAN 条只补最近的, gap 写明跳过的游标段; 过滤在服务端执行 (切点 ctx.stream.subscribe / ctx.stream.match)
import { QUOTA_STATUSES, quotaErrorLike } from "./agent-quota";
import { API_V1 } from "./constants";
import type { CtxMsg, CtxMsgKind } from "./ctx";

export const PATH_CTX_STREAM = `${API_V1}/ctx/stream`;

// 查询参数: room / topic / from / kind / agent 可逗号分隔多个; mention=1 只要 @ 我的
export const CTX_STREAM_Q = {
  cursor: "cursor",
  wait: "wait",
  limit: "limit",
  room: "room",
  topic: "topic",
  from: "from",
  kind: "kind",
  mention: "mention",
  // #1117: 只要这些 Agent (令牌 id 或名字) 的操作状态; 只收窄操作状态, 不挡消息
  agent: "agent",
  // #1409: hxoad 读副本的连接, 多收 listen 预设的触发帧 (带全文 text) 与 ctx_relay_dirty; 要 read 与 listen 权限
  relay: "relay",
  // #1730: 读副本认 hello 的 listen: false; 带上时没有 listen 的令牌也能开 relay, 只收流与 dirty 帧
  ro: "ro",
  // #1426: 读副本连接对应的 hxoa 推送接入 id, Hub 按这条 WS 开着判 hxoad 在线
  hxoa: "hxoa",
  // #1803: 读副本要人员池镜像 (ctx_relay_agents); 只给有 dispatch 的令牌推
  agents: "agents",
  // #2350: 长轮询要回合段, 值是上一批的 turnAt (第一次给 0); 不带的旧客户端批里没有 turns
  turn: "turn",
} as const;

// 补发最多回看多少条; 超过的标 gap
export const CTX_STREAM_SCAN = 2000;
// 一批最多扫多少条 (长轮询一次回应, WS 一帧)
export const CTX_STREAM_BATCH = 200;
// 长轮询不带 wait 时挂多久 (#2003): 同 CTX_DEFAULT_WAIT_S, 等于上限; 上限 55 留足 CF 边缘 100 秒空闲限的余量
export const CTX_STREAM_DEFAULT_WAIT_S = 55;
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
  kinds?: (CtxMsgKind | typeof CTX_OP_KIND | typeof CTX_ASK_KIND)[];
  mentionOnly?: boolean;
  agents?: string[];
};

// 群密钥也能订本流 (#1195): 订阅身份 id 是 key:<keyId>, 范围是这把 key 的读群白名单, 不另造外接令牌
export const CTX_STREAM_KEY_PREFIX = "key:";
export const ctxStreamKeyId = (keyId: string) => CTX_STREAM_KEY_PREFIX + keyId;

// /ctx/listen 是本流的 "触发" 预设 (#1195): 订阅条件固定只要 @ 我, 再过 agent.trigger.fire 且没被桥接接走才送, 帧与回应保持触发包旧形状
export const CTX_LISTEN_PRESET: CtxStreamFilter = { mentionOnly: true };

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
  // 回合卡的回合状态 (#2403, 同 CtxMsg.turn; 不叫 turn, 段帧的 turn 是卡 id): 等回复的一方据它不把进行中卡上的过渡话当回完
  turnState?: import("./ctx-turn").CtxMsgTurn;
  // 只给读副本的连接 (#1794): 这条的原始消息 (同读接口归一, 未去重名未截断), 副本据此补页
  msg?: CtxMsg;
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
  // #2350: 带了 turn 参数才有; turnAt 是下次要带的 turn
  turns?: CtxTurnSeg[];
  turnAt?: number;
};

// 回合段 (#2350 P5): 桥接回合卡每接上一段上游回复推一帧 ctx_turn, 只在内存不写库, 不推游标; 回合卡本身照旧是 card 消息 (开张与落定进库)
// turn 是回合卡的消息 id, n 是段号 (1 起, 同一回合同一上游消息永远同号), src 是上游消息 id; 下游按 (turn, n) 去重, 断线重连或服务端重建可能重推
// tid 是本实例单调的段序号, 长轮询按它续; 读副本连接不推 (副本转发另做)
export const CTX_TURN_FRAME = "ctx_turn";
export type CtxTurnSeg = Omit<CtxStreamEvent, "cursor" | "msg" | "turnState"> & { turn: string; n: number; src: string; tid: number };
export type CtxTurnFrame = { t: typeof CTX_TURN_FRAME; event: CtxTurnSeg };

// WS 帧: 连上先给 hello (生效的过滤, 心跳), 之后补发批与实时消息都是 ctx_stream; 客户端发来的帧只认 PING_TEXT
export type CtxStreamHello = {
  t: "ctx_stream_hello";
  cursor: number;
  head: number;
  filter: CtxStreamFilter;
  heartbeatS: number;
  // 会推直连 ask 的回复到帧 ctx_ask (#1169); 旧服务端没有, 客户端据此退回取回复的老办法
  ask?: boolean;
  // relay 模式生效 (#1409): 这条连接也收触发帧与 dirty 帧
  relay?: boolean;
  // relay 连接 (#21337): ctx.stream.match 此刻只有 core (协议 ctxStreamMatches), 副本可以照它答带过滤的流; 没有或 false 时带过滤的回落 CF
  matchCore?: boolean;
  // relay 连接 (#1730): 令牌没有 listen, 这条连接不收触发帧, 副本的 listen 要回落 CF; 有 listen 时不带
  listen?: false;
  // relay 连接 (#1794): 流事件带 msg, 读接口认 relay_model=1, row 帧带 seq, 副本可按页增量
  model?: true;
  // relay 连接 (#1837): 连上先收在跑回合快照 ctx_op_snap, 之后 ctx_op / ctx_ask, 副本可答等待 (ctx-relay.ts CTX_RELAY_OPS / CTX_RELAY_DISPATCH)
  ops?: true;
  // relay 连接 (#1837): ctx.stream.op 与 ctx.stream.ask 此刻只有 core, 副本可照协议 ctxOpMatches 答带 agent / room 的等待; false 时带过滤的与 ask 等待回 409 relay_filter
  opCore?: boolean;
};
export type CtxStreamFrame = { t: "ctx_stream" } & CtxStreamBatch;

const KINDS: readonly string[] = ["text", "image", "file", "card", "feed", "mail", "bundle", "op_state", "ask_reply"];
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
  const agents = csv(q.get(CTX_STREAM_Q.agent)).map((a) => a.replace(/^ctx:/, ""));
  if ([rooms, topics, from, kinds, agents].some((l) => l.length > CTX_STREAM_FILTER_MAX)) return `每种条件最多 ${CTX_STREAM_FILTER_MAX} 个`;
  if (topics.some((t) => !/^\d+$/.test(t))) return "topic 要是议题 id (数字)";
  const bad = kinds.find((k) => !KINDS.includes(k));
  if (bad) return `kind 只能是 ${KINDS.join(", ")}`;
  if (rooms.length) out.rooms = rooms;
  if (topics.length) out.topics = topics.map(Number);
  if (from.length) out.from = from;
  if (kinds.length) out.kinds = kinds as CtxStreamFilter["kinds"];
  if (agents.length) out.agents = agents;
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

// 操作状态 (#1053): 桥接派活每次状态迁移推一帧 ctx_op, 只走 WS 实时帧, 不落库, 没有游标 (断线期间的不补, 落定状态以 ctx_bridge / 回合卡为准)
// forwarded 已转给网关, switching 换 IP 等新出口稳定 (retryAt 后重发), delivered 送达 (via run: 网关 run.started 上游开始, #1055; reply: 首条回复到, 旧网关), unacked 订了运行事件的网关收下 CTX_OP_UNACKED_MS 还没开始 (非终态), done 回合落定, failed 失败 (reason)
export const CTX_OP_KIND = "op_state";
export type CtxOpPhase = "queued" | "forwarded" | "switching" | "delivered" | "unacked" | "done" | "failed";
export const CTX_OP_UNACKED_MS = 90_000;
// 上游报的额度 (网关 run.failed 的 quota, #1055); resetAt 毫秒
export type CtxOpQuota = { used?: number; total?: number; resetAt?: number };
export type CtxOpReason = "ip" | "no_quota" | "network" | "send_fail" | "auth" | "gone" | "timeout" | "unstarted";
export type CtxOpState = {
  kind: typeof CTX_OP_KIND;
  op: "dispatch";
  // 起这一回合的那条 @ 的 seq
  seq: number;
  room: string;
  agent: string;
  agentName: string;
  // 接它进来的父令牌 (自助接入) id, 有才给
  issuer?: string;
  state: CtxOpPhase;
  reason?: CtxOpReason;
  detail?: string;
  retryAt?: number;
  rotations?: number;
  quota?: CtxOpQuota;
  via?: "run" | "reply";
  ts: number;
  // 给人看的一行, 服务端按 ctxOpText 写好, 客户端原样打印
  text: string;
};
export type CtxOpFrame = { t: "ctx_op"; event: CtxOpState };
// 在跑回合快照 (#1117): 收操作状态的 WS 每次连上 (含重连), 在补发前推一帧, ops 是此刻还开着的回合 (排队, 等回调, 盯梢中), 每回合一条;
// 订阅方据此知道目标是不是正在跑, 重连后对账: 等的回合不在快照里就是断线期间落定了, 不靠轮询补
export type CtxOpSnapFrame = { t: "ctx_op_snap"; ops: CtxOpState[]; ts: number };
/** 这个订阅要不要快照: 和 ctxOpMatches 同一口径, 只是不看具体群。 */
export function ctxOpSnapWanted(f: CtxStreamFilter): boolean {
  if (f.kinds) return f.kinds.includes(CTX_OP_KIND);
  return !f.from && !f.mentionOnly;
}

const SECOND = 1000;
const OP_STATE_TEXT: Record<CtxOpPhase, string> = { queued: "排队中", forwarded: "已转给它", switching: "换 IP 中", delivered: "已送达", unacked: `网关收下 ${CTX_OP_UNACKED_MS / SECOND} 秒还没开始`, done: "已停下", failed: "失败" };
const OP_VIA_TEXT = { run: "上游已开始", reply: "首条回复到" } as const;
const OP_REASON_TEXT: Record<CtxOpReason, string> = { ip: "IP 被拦", no_quota: "额度不足", network: "网络不通", send_fail: "发送失败", auth: "网关令牌失效", gone: "它已结束或过期", timeout: "超时没等到回调", unstarted: "@ 后没开工" };
/** 一行人话: "[派活] 名字 #seq 失败: IP 被拦 (已换 3 次)"。 */
export function ctxOpText(o: Omit<CtxOpState, "text">): string {
  const head = `[派活] ${o.agentName} #${o.seq} ${OP_STATE_TEXT[o.state]}`;
  if (o.state === "switching") return `${head} (第 ${o.rotations ?? 1} 次${o.retryAt ? `, ${Math.max(0, Math.round((o.retryAt - o.ts) / SECOND))} 秒后重发` : ""})`;
  if (o.state === "delivered") return `${head} (${OP_VIA_TEXT[o.via ?? "reply"]})`;
  if (o.state !== "failed") return head;
  const why = o.reason ? OP_REASON_TEXT[o.reason] : o.detail || "";
  const used = o.quota?.used !== undefined && o.quota.total !== undefined ? ` (已用 ${o.quota.used}/${o.quota.total})` : "";
  return `${head}: ${why}${o.reason === "ip" && o.rotations ? ` (已换 ${o.rotations} 次)` : ""}${used}`;
}

const STATUS_AUTH = [401];
const STATUS_GONE = [404, 410];
const STATUS_QUOTA = [409, ...QUOTA_STATUSES];
const STATUS_FORBIDDEN = 403;
const STATUS_SERVER = 500;
/** 失败原因分类 (服务端发 op_state failed 时写 reason): 换过 IP 仍 403 是 ip, 409 / 402 / 429 或像额度的报错是 no_quota, 401 auth, 404 / 410 gone, 5xx (含连不上, 超时) network, 其余 send_fail。 */
export function ctxOpReasonOf(x: { status?: number; message: string; rotated?: number }): CtxOpReason {
  const s = x.status ?? 0;
  if (s === STATUS_FORBIDDEN && x.rotated) return "ip";
  if (STATUS_QUOTA.includes(s) || quotaErrorLike(x.message)) return "no_quota";
  if (s === STATUS_FORBIDDEN) return "ip";
  if (STATUS_AUTH.includes(s)) return "auth";
  if (STATUS_GONE.includes(s)) return "gone";
  if (s >= STATUS_SERVER) return "network";
  return "send_fail";
}

/** 操作状态帧送不送这个订阅 (切点 ctx.stream.op 的 core): kind 指定了就要含 op_state; 没指定 kind 时 from / mention 只收窄消息, 也就不送; 指定了群就要在里面; agent (#1117) 只认那些 Agent 的令牌 id 或名字; topic 只收窄消息, 不挡操作状态。 */
export function ctxOpMatches(o: CtxOpState, f: CtxStreamFilter): boolean {
  const asked = f.kinds?.includes(CTX_OP_KIND);
  if (f.kinds && !asked) return false;
  if (!asked && (f.from || f.mentionOnly)) return false;
  if (f.agents && !f.agents.includes(o.agent) && !f.agents.includes(o.agentName)) return false;
  return !f.rooms || f.rooms.includes(o.room);
}

// 直连 ask 回复到 (#1169): 网关回调或跟进落定时推一帧 ctx_ask, 只走 WS 不落库, 没有游标; 等的一方收到后 GET /ctx/dispatch/{messageId} 取一次, 断线期间的靠重连后取一次对账
export const CTX_ASK_KIND = "ask_reply";
export type CtxAskReply = {
  kind: typeof CTX_ASK_KIND;
  // 发活时回给调用方的 messageId (认不出时是网关里的原 id)
  messageId: string;
  gateway: string;
  // done / error / interrupted; done 只说明有回复写完, 回合是否结束以取回的 pending 为准
  status: string;
  ts: number;
};
export type CtxAskFrame = { t: "ctx_ask"; event: CtxAskReply };

/** 回复到帧送不送这个订阅的订阅条件部分 (切点 ctx.stream.ask 的 core 还要核令牌): kind 指定了就要含 ask_reply; 没指定 kind 时带了群, 议题, 发送者, @ 或 Agent 条件的订阅不收 (这些只收窄别的帧)。 */
export function ctxAskMatches(f: CtxStreamFilter): boolean {
  if (f.kinds) return f.kinds.includes(CTX_ASK_KIND);
  return !f.rooms && !f.topics && !f.from && !f.mentionOnly && !f.agents;
}
