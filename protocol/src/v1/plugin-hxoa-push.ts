import { API_V1 } from "./constants";
import { PROGRESS_STEP_ITEM_MAX } from "./progress-card";
import { HXOA_DISPATCH, parseHxoaDispatch, type HxoaDispatch } from "./plugin-hxoa-dispatch";

// hxoad 外推 (#612 P10, hxoa 侧 HengXin666/hxoa#28): 心跳有变化时推, 无变化按保活间隔 (#1426, 旧 hxoad 每分钟), 令牌有变化时推事件; 请求体用登记时给的密钥签 HMAC-SHA256
export const PATH_HXOA_PUSH = `${API_V1}/hxoa/{id}/push`;
// 令牌事件审计 (接入主人读), 界面后做; #1355 起 Hub 不再记, 这里只回冻结表里之前的历史
export const PATH_HXOA_AUDIT = `${API_V1}/hxoa/{id}/audit`;
// hxoad 直连读令牌事件审计 (#1355): GET ?conn=&before=&limit=, Bearer 总览令牌且其 audit 声明列了 conn; 回 { events: HxoaAuditEvent[], more }
export const HXOAD_AUDIT_PATH = "/v1/overview/audit";
export const HXOA_PUSH_SIG_HEADER = "X-Hxoa-Signature";
export const HXOA_PUSH_EVENT_HEADER = "X-Hxoa-Event";
export const HXOA_PUSH_SIG_PREFIX = "sha256=";
// hxoad 签名读 Hub 的请求 (#1376, GET /api/v1/github/tracked): unix 秒, 签进签名正文, 偏离服务端超过 HXOA_TS_SKEW_MS 不认
export const HXOA_TS_HEADER = "X-Hxoa-Timestamp";
export const HXOA_TS_SKEW_MS = 300_000;
export const HXOA_PUSH_EVERY_S = 60;
// 与 hxoa 自己判令牌离线同一个数: 3 分钟没心跳算 hxoad 离线
export const HXOA_PUSH_OFFLINE_MS = 180_000;
// 心跳无变化时最长多久保活一次, 登记推送时下发给 hxoad, 两边同一个数 (#1426)
export const HXOA_PUSH_KEEPALIVE_S = 600;
const KEEPALIVE_MAX_S = 3600;
// 合批 (#1994): 登记推送时下发 batch 秒数, hxoad 发送端把几秒内的令牌事件与同拍心跳合成一个 POST (心跳不等); 体 type "batch", msgs 按队列顺序, 整体签名
export const HXOA_PUSH_BATCH = "batch";
export const HXOA_PUSH_BATCH_S = 3;
export const HXOA_PUSH_BATCH_MAX = 64;
const BATCH_S_MAX = 10;
export const HXOA_TOKEN_EVENTS = ["created", "deleted", "connected", "bye", "offline"] as const;
export type HxoaTokenEventKind = (typeof HXOA_TOKEN_EVENTS)[number];
export const HXOA_TOKEN_EVENT_LABEL: Record<HxoaTokenEventKind, string> = { created: "新建", deleted: "删除", connected: "连上", bye: "结束", offline: "掉线" };

export type HxoaPushWs = { id: string; name: string; homeLib?: boolean; tokens: number; online: string[] };
// stepTitle: 正在做的那步叫什么 (#879, hxoad 心跳 step_title, 旧 hxoad 不带)
export type HxoaPushLane = { tok: string; label: string; agent?: string; ws: string; state: string; last?: number; step?: { done: number; total: number }; stepTitle?: string; ckpt?: { phase: string; decision: string } };
// keepaliveS: 这台 hxoad 无变化时多久保活一次 (#1426), 旧 hxoad 不带即每分钟一次; batchS: 这台在合批 (#1994), 不带即没登记上或不认
export type HxoaHeartbeat = { type: "heartbeat"; at: number; server: string; publicUrl: string; workspaces: HxoaPushWs[]; lanes: HxoaPushLane[]; keepaliveS?: number; batchS?: number };
export type HxoaPushToken = { id: string; workspace: string; label: string; lastIp?: string; ops?: number };
export type HxoaTokenEvent = { type: "token"; at: number; server: string; event: HxoaTokenEventKind; token: HxoaPushToken; workspace?: { id: string; name: string } };
export type HxoaPushMsg = HxoaHeartbeat | HxoaTokenEvent | HxoaDispatch;
// 一个推送体 (#1994): type 是体自己的 (与 X-Hxoa-Event 比), msgs 是要按顺序处理的条目, 单条体即一条
export type HxoaPushBody = { type: HxoaPushMsg["type"] | typeof HXOA_PUSH_BATCH; msgs: HxoaPushMsg[] };

// 推送登记的状态: on 已登记; pending 正在登记; old hxoad 没有推送接口 (照旧轮询); error 登记失败; 没有行即没开
export const HXOA_PUSH_STATES = ["on", "pending", "old", "error"] as const;
export type HxoaPushState = (typeof HXOA_PUSH_STATES)[number];
// 按心跳判的 hxoad 在线: unknown = 这次服务启动后没收到过心跳, 由轮询定
export type HxoaPresence = "online" | "offline" | "unknown";

/** 心跳隔多久算 hxoad 离线: 带保活的是保活间隔加 3 分钟宽限, 旧 hxoad 照旧 3 分钟。 */
export const staleMsOf = (keepaliveS?: number): number => (keepaliveS ? keepaliveS * 1000 + HXOA_PUSH_OFFLINE_MS : HXOA_PUSH_OFFLINE_MS);

/** 切点 workspace.presence 的 core: 实现: 没收到过心跳是 unknown, staleMs 内有心跳在线, 否则离线。 */
export function presenceOf(beatAt: number | undefined, now: number, staleMs = HXOA_PUSH_OFFLINE_MS): HxoaPresence {
  if (beatAt === undefined) return "unknown";
  return now - beatAt <= staleMs ? "online" : "offline";
}

export type HxoaAuditEvent = { id: number; at: number; got: number; event: HxoaTokenEventKind; tok: string; label: string; ws?: string; wsName?: string; ip?: string };
export type HxoaPushInfo = { state: HxoaPushState | "off"; tried?: number; error?: string; beatAt?: number; presence: HxoaPresence };
// frozen: events 是 #1355 前的历史 (Hub 不再记); direct: 之后的到 hxoad 这个路径直连读
export type HxoaAudit = { push: HxoaPushInfo; events: HxoaAuditEvent[]; more: boolean; frozen: true; direct: string };
export const HXOA_AUDIT_LIMIT = 50;
export const HXOA_AUDIT_MAX = 100;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const ID_MAX = 128;
const TEXT_MAX = 2000;
const STEP_RE = /^(\d+)\/(\d+)$/;
const CKPT_SEP = ": ";

class Bad extends Error {}
const need = (ok: boolean, at: string, what: string) => {
  if (!ok) throw new Bad(`${at}: ${what}`);
};
const id = (o: Obj, k: string, at: string): string => {
  need(typeof o[k] === "string" && (o[k] as string).length > 0 && (o[k] as string).length <= ID_MAX, `${at}${k}`, "要是非空字符串");
  return o[k] as string;
};
const text = (o: Obj, k: string): string => (typeof o[k] === "string" ? (o[k] as string).slice(0, TEXT_MAX) : "");
// Go 的时间是 RFC 3339 (带纳秒), 零值 0001-01-01 当作没有
// 保活秒数: 正整数, 夹到 [HXOA_PUSH_EVERY_S, KEEPALIVE_MAX_S], 别的当没带
const keepalive = (v: unknown): { keepaliveS?: number } => (typeof v === "number" && Number.isInteger(v) && v > 0 ? { keepaliveS: Math.min(Math.max(v, HXOA_PUSH_EVERY_S), KEEPALIVE_MAX_S) } : {});
// 合批秒数: 1..BATCH_S_MAX 的整数, 别的当没带
const batch = (v: unknown): { batchS?: number } => (typeof v === "number" && Number.isInteger(v) && v > 0 && v <= BATCH_S_MAX ? { batchS: v } : {});
const time = (v: unknown): number | undefined => {
  const t = typeof v === "string" && !v.startsWith("0001") ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? t : undefined;
};

function wsOf(v: unknown, at: string): HxoaPushWs {
  need(isObj(v), at, "要是对象");
  const o = v as Obj;
  const online = Array.isArray(o.online_tokens) ? o.online_tokens.filter((t): t is string => typeof t === "string") : [];
  return { id: id(o, "id", `${at}.`), name: text(o, "name"), ...(o.home_lib === true ? { homeLib: true } : {}), tokens: typeof o.tokens === "number" ? o.tokens : 0, online };
}

function laneOf(v: unknown, at: string): HxoaPushLane {
  need(isObj(v), at, "要是对象");
  const o = v as Obj;
  const step = STEP_RE.exec(text(o, "step"));
  const ckpt = text(o, "ckpt");
  const stepTitle = text(o, "step_title").trim().slice(0, PROGRESS_STEP_ITEM_MAX);
  const cut = ckpt.indexOf(CKPT_SEP);
  const last = time(o.last);
  return {
    tok: id(o, "tok", `${at}.`),
    label: text(o, "label"),
    ...(text(o, "agent") ? { agent: text(o, "agent") } : {}),
    ws: text(o, "ws"),
    state: text(o, "state"),
    ...(last !== undefined ? { last } : {}),
    ...(step ? { step: { done: Math.min(Number(step[1]), Number(step[2])), total: Number(step[2]) } } : {}),
    ...(step && stepTitle ? { stepTitle } : {}),
    ...(ckpt ? { ckpt: cut < 0 ? { phase: ckpt, decision: "" } : { phase: ckpt.slice(0, cut), decision: ckpt.slice(cut + CKPT_SEP.length) } } : {}),
  };
}

function tokenOf(v: unknown): HxoaPushToken {
  need(isObj(v), "token", "要是对象");
  const o = v as Obj;
  return { id: id(o, "id", "token."), workspace: text(o, "workspace"), label: text(o, "label"), ...(text(o, "last_ip") ? { lastIp: text(o, "last_ip") } : {}), ...(typeof o.ops === "number" ? { ops: o.ops } : {}) };
}

/** 校验 hxoad 推来的一条 (P9 契约); 不合格返回指明字段的错误文字。认心跳, 令牌事件与派活上报 (#2622, at 是 unix 毫秒), 其余字段丢掉。 */
export function parseHxoaPush(raw: unknown): HxoaPushMsg | string {
  try {
    need(isObj(raw), "body", "要是对象");
    const o = raw as Obj;
    if (o.type === HXOA_DISPATCH) return parseHxoaDispatch(o);
    const at = time(o.at);
    need(at !== undefined, "at", "要是 RFC 3339 时间");
    const base = { at: at!, server: text(o, "server") };
    if (o.type === "heartbeat") {
      const ws = Array.isArray(o.workspaces) ? o.workspaces : [];
      const act = isObj(o.activity) && Array.isArray(o.activity.lanes) ? o.activity.lanes : [];
      return { type: "heartbeat", ...base, publicUrl: text(o, "public_url"), workspaces: ws.map((w, i) => wsOf(w, `workspaces[${i}]`)), lanes: act.map((l, i) => laneOf(l, `activity.lanes[${i}]`)), ...keepalive(o.keepalive), ...batch(o.batch) };
    }
    need(o.type === "token", "type", "只能是 heartbeat / token / dispatch");
    need((HXOA_TOKEN_EVENTS as readonly unknown[]).includes(o.event), "event", `只能是 ${HXOA_TOKEN_EVENTS.join(" / ")}`);
    const w = isObj(o.workspace) && typeof o.workspace.id === "string" ? { workspace: { id: o.workspace.id, name: text(o.workspace, "name") } } : {};
    return { type: "token", ...base, event: o.event as HxoaTokenEventKind, token: tokenOf(o.token), ...w };
  } catch (e) {
    if (e instanceof Bad) return e.message;
    throw e;
  }
}

/** 校验一个推送体 (#1994): 单条照 parseHxoaPush; type "batch" 的 msgs 逐条校验, 保持顺序, 1..HXOA_PUSH_BATCH_MAX 条, 不嵌套。不合格返回指明位置的错误文字。 */
export function parseHxoaPushBody(raw: unknown): HxoaPushBody | string {
  if (!isObj(raw) || raw.type !== HXOA_PUSH_BATCH) {
    const m = parseHxoaPush(raw);
    return typeof m === "string" ? m : { type: m.type, msgs: [m] };
  }
  const list = raw.msgs;
  if (!Array.isArray(list) || list.length === 0 || list.length > HXOA_PUSH_BATCH_MAX) return `msgs: 要是 1 到 ${HXOA_PUSH_BATCH_MAX} 条的数组`;
  const msgs: HxoaPushMsg[] = [];
  for (const [i, v] of list.entries()) {
    const m = parseHxoaPush(v);
    if (typeof m === "string") return `msgs[${i}].${m}`;
    msgs.push(m);
  }
  return { type: HXOA_PUSH_BATCH, msgs };
}
