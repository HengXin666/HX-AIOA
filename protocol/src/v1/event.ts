import { feedText, parseFeed, type FeedData } from "./feed";
import type { BundleInfo, MsgCard } from "./chat-ext";
import type { FileRef } from "./files";
import type { ActTarget, LiveInfo, RemindInfo } from "./live";
import type { FlowConfirm } from "./workflow";
import type { MailCardInfo, MailInfo } from "./mail";
import type { AgentFace } from "./agent-face";
import type { NavTarget } from "./nav";
import type { KbRef } from "./kb";
import type { Reaction } from "./reaction";
import type { Poll } from "./poll";
import type { EditedInfo } from "./edit";
import {
  EVENT_STATUSES,
  KINDS,
  MAX_ACTIONS,
  MAX_ID_LENGTH,
  MAX_REPORT_LENGTH,
  MAX_SUMMARY_LENGTH,
  MAX_TARGETS,
  MAX_TITLE_LENGTH,
  PRIORITIES,
  SEVERITIES,
  type DeliveryChannel,
  type EventStatus,
  type Kind,
  type Priority,
  type RuleAction,
  type Severity,
} from "./constants";
import type { ProgressCard } from "./progress-card";
import type { TaskSnapshot } from "./task";
import type { Topic } from "./topic";
import type { ThreadKind } from "./thread";

// kind: 外接令牌发的消息由服务端盖上 Agent 种类 (#586), 读法见 agent-kinds 的 sourceAgentKind
// mode: 同时盖上接入方式 (#904, CtxAgentMode: bridge / readwrite / readonly), 群流按它分桥接与非桥接排法, 不再靠 ctx: 前缀猜
// face: Agent 来源的头像 (#1839, 切点 agent.face 的结果), 只由服务端填, 手机系统推送照它画
export type SourceRef = { id: string; name: string; icon?: string; type?: string; kind?: string; mode?: string; face?: AgentFace };

export type Threshold = { warn?: number; crit?: number };
export type MetricData = {
  values: Record<string, number>;
  units?: Record<string, string>;
  thresholds?: Record<string, Threshold>;
};
export type EventData = {
  title: string;
  summary?: string;
  severity: Severity;
  status?: EventStatus;
  url?: string;
  // 点开去哪 (跳转目标, 见 nav.ts); 带它时 url = navHref(open), 给不认 open 的旧客户端
  open?: NavTarget;
  // HTML 卡片 (周报之类): 客户端在沙箱里渲染, 不跑脚本不联网; 通知与列表仍用 title / summary
  html?: string;
  // 附件: 先 POST /files 上传, 发消息时只带 file id, 服务端换成完整引用
  file?: FileRef;
  // 统一推送卡片 (见 feed.ts): 有它时客户端原生画条目, 不用 html
  feed?: FeedData;
  // 邮件群里的信: 发件人, 收件账号, 厂商, 验证码; 只由服务端填写
  mail?: MailInfo;
  // 邮件群的聚合卡 (#1594, mail.ts): 只由服务端填写, 同 id 原地改
  mailCard?: MailCardInfo;
  // 合并转发卡片 (#132): 只由服务端填写
  bundle?: BundleInfo;
  // 聚合卡片 (#685, chat-ext.ts): 只由服务端填写
  card?: MsgCard;
  // 实时通知 (#223, live.ts): 只由服务端填写
  live?: LiveInfo;
  // 定时本机提醒 (#223, live.ts): 只由服务端填写
  remind?: RemindInfo;
  // 派活进度卡 (#612 P11, progress-card.ts): 只由服务端填写, 同一张卡换内容时同 id 重发
  progress?: ProgressCard;
  // 工作流步骤 (#819, workflow.ts): 只由服务端填写; fresh 表示这一步 @ 的 Agent 在新对话里做
  flow?: FlowMark;
  // 群流里的议题卡与结论消息 (#830, topic.ts): 只由服务端填写, 卡随议题改动同 id 重发
  topic?: Topic;
  // 投票 (#1033 片8, poll.ts): 只由服务端填写, 投票原地改这条
  poll?: Poll;
  // 系统提示行 (#894, 额度预警与同组切换): 两端画成居中灰字一行 (同 "撤回了一条消息"), 不画头像与气泡; 只由服务端填写
  systemLine?: true;
  // 额度系统行 (#1360): 哪把令牌, 预警还是用完; 只由服务端填写, 越线状态不落库, 回收后读它恢复
  quota?: { gid: string; kind: "low" | "out" };
  // 知识库引用 (#953, kb.ts): 正文里 [kb:来源:引用] 按发消息的令牌核对后的结果; 只由服务端填写
  kb?: KbRef[];
  // 回执并进回合卡 (#22166 #1784): 回合落定后把回执的 @ 带在这一回合那张卡上 (不再另发一条), seq 是起回合那条 @ 的 seq, to 是派活的 Agent, state 是并进时的状态; 只由服务端填写
  rcpt?: { seq: number; to: string; state?: "done" | "error" };
  // 协作线程消息 (#2425, thread.ts): 这条群消息是哪条线程的第几条, 两端按它画进议题的协作分段; 只由服务端填写
  thread?: { id: string; seq: number; kind: ThreadKind };
  // 接着线程回的回合卡 (#2595, thread-fold.ts): 云 Agent 回的是线程消息 (或接着线程的卡) 时盖上, 两端只在线程里画, 议题流留一行折叠; 只由服务端填写
  threadReply?: { id: string };
};
// confirm (#819): 等我确认节点在群里那张卡, 放行后同 id 重发换状态
export type FlowMark = { run: string; node: string; fresh?: boolean; confirm?: FlowConfirm };
export type ReportData = {
  title: string;
  summary?: string;
  markdown?: string;
  html?: string;
  blocks?: unknown[];
  refs?: string[];
  period?: string;
};
// act: 点按钮直接调插件界面动作 (#223), 只由服务端填写, 外部写入时丢掉
export type EventAction = { id: string; label: string; style?: "primary" | "danger"; url?: string; act?: ActTarget };

// 引用: 被引用消息的快照, 原消息被清理后仍能显示
export type MsgRef = { seq: number; id: string; src: string; text: string };
// 转发: 原消息的来源与时间
export type FwdInfo = { src: string; ts: number; channel?: string };

// 撤回 / 删除留下的墓碑: 同 id 换新 seq 下发, 各端据此删掉或改成 "已撤回"; seq 是被替换那条的旧序号
export const DELETE_MODES = ["recall", "delete"] as const;
export type DeleteMode = (typeof DELETE_MODES)[number];
export type DeletedInfo = { mode: DeleteMode; at: number; seq: number };

// 规则引擎的决定, 随事件保存, 便于追溯为什么响铃或没响
export type RouteInfo = {
  action: RuleAction;
  channels: DeliveryChannel[];
  rule?: string;
  merged?: number;
  reason?: string;
};

type Common = {
  id: string;
  seq: number;
  ts: number;
  source: SourceRef;
  subject?: string;
  channel?: string;
  priority: Priority;
  dedupeKey?: string;
  groupKey?: string;
  actions?: EventAction[];
  ttl?: number;
  expires?: number;
  resolved?: boolean;
  root?: string;
  cid?: string;
  route?: RouteInfo;
  reply?: MsgRef;
  fwd?: FwdInfo;
  deleted?: DeletedInfo;
  // 发送者的账号 id (人发的聊天消息); 客户端据此判断是不是自己发的
  by?: string;
  // 被 @ 的: 账号 id, "agent:<keyId>", "all" (#131)
  mentions?: string[];
  // 机器人连续接力的深度 (#321): 外接机器人发的消息才有, 人发的算 0, 超过上限不再触发机器人
  hop?: number;
  // 议题里的消息 (#830): 议题 id (根 seq); 群流不显示, 只在议题里
  topic?: number;
  // 表情反应 (#999): 没人贴过时没有
  reactions?: Reaction[];
  // 编辑过 (#1033 片6): 没改过时没有
  edited?: EditedInfo;
  // 原地落定的版本号 (#1463): 回合卡落定时原地改, seq 不变 (位置与引用不动), 从同一序列另取一个号记在这里; 增量补拉按 evCursor 比游标
  rev?: number;
};
/** 增量补拉的游标 (#1463): 原地落定过的按 rev, 否则 seq。客户端记 "见过的最大游标" 时用它, 排序仍按 seq。 */
export const evCursor = (ev: { seq: number; rev?: number }): number => Math.max(ev.seq, ev.rev ?? 0);
export type MetricEnvelope = Common & { kind: "metric"; data: MetricData };
export type EventEnvelope = Common & { kind: "event"; data: EventData };
export type TaskEnvelope = Common & { kind: "task"; data: TaskSnapshot };
export type ReportEnvelope = Common & { kind: "report"; data: ReportData };
export type Envelope = MetricEnvelope | EventEnvelope | TaskEnvelope | ReportEnvelope;

// 外部写入时的形状: id/seq/source 由服务端填, kind 默认 event, 允许 title/summary 等简写
export type EventInput = {
  kind: Exclude<Kind, "task">;
  channel?: string;
  to?: string[];
  subject?: string;
  priority?: Priority;
  dedupeKey?: string;
  groupKey?: string;
  actions?: EventAction[];
  ttl?: number;
  resolved?: boolean;
  ts?: number;
  // 只由服务端内部填写 (聊天发送), 外部写入不解析
  reply?: MsgRef;
  fwd?: FwdInfo;
  mentions?: string[];
  hop?: number;
  topic?: number;
  data: MetricData | EventData | ReportData;
};

export type Parsed<T> = { ok: true; value: T } | { ok: false, error: string };

const str = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
const optStr = (v: unknown, max: number) => v === undefined || (typeof v === "string" && v.length <= max);
const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T =>
  typeof v === "string" && (list as readonly string[]).includes(v);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function defaultPriority(kind: Kind, data: unknown): Priority {
  const d = (isObj(data) ? data : {}) as Record<string, unknown>;
  if (kind === "report") return "worth_reading";
  if (kind === "task") return d.state === "waiting" ? "need_me" : "happening";
  if (kind === "event") {
    if (d.severity === "critical") return "need_me";
    if (d.severity === "info") return "worth_reading";
  }
  return "happening";
}

function parseMetric(d: Record<string, unknown>): MetricData | string {
  if (!isObj(d.values)) return "metric 需要 data.values";
  if (!Object.values(d.values).every((x) => typeof x === "number")) return "data.values 只能是数值";
  const out: MetricData = { values: d.values as Record<string, number> };
  if (isObj(d.units)) out.units = d.units as Record<string, string>;
  if (isObj(d.thresholds)) out.thresholds = d.thresholds as Record<string, Threshold>;
  return out;
}

function parseEventData(d: Record<string, unknown>): EventData | string {
  let feed: FeedData | undefined;
  if (d.feed !== undefined) {
    const f = parseFeed(d.feed);
    if (typeof f === "string") return f;
    feed = f;
  }
  const title = d.title ?? d.text ?? (feed ? feedText(feed).split("\n")[0] : undefined);
  if (!str(title, MAX_TITLE_LENGTH)) return "event 需要 title (不超过 300 字)";
  if (!optStr(d.summary, MAX_SUMMARY_LENGTH)) return "summary 过长";
  const severity = d.severity ?? "normal";
  if (!oneOf(SEVERITIES, severity)) return "severity 取值错误";
  if (d.status !== undefined && !oneOf(EVENT_STATUSES, d.status)) return "status 取值错误";
  const out: EventData = { title, severity };
  if (typeof d.summary === "string" && d.summary) out.summary = d.summary;
  if (d.status) out.status = d.status as EventStatus;
  if (typeof d.url === "string" && d.url) out.url = d.url;
  if (d.html !== undefined) {
    if (typeof d.html !== "string" || d.html.length > MAX_REPORT_LENGTH) return "html 过大 (上限 64KB)";
    if (d.html) out.html = d.html;
  }
  if (feed) {
    out.feed = feed;
    if (!out.summary) out.summary = feedText(feed).split("\n")[1];
  }
  return out;
}

function parseReport(d: Record<string, unknown>): ReportData | string {
  if (!str(d.title, MAX_TITLE_LENGTH)) return "report 需要 title";
  const size = JSON.stringify(d).length;
  if (size > MAX_REPORT_LENGTH) return "报告过大 (上限 64KB)";
  const out: ReportData = { title: d.title };
  if (typeof d.summary === "string") out.summary = d.summary;
  if (typeof d.markdown === "string") out.markdown = d.markdown;
  if (typeof d.html === "string" && d.html) out.html = d.html;
  if (Array.isArray(d.blocks)) out.blocks = d.blocks;
  if (Array.isArray(d.refs)) out.refs = d.refs.filter((x): x is string => typeof x === "string");
  if (typeof d.period === "string") out.period = d.period;
  return out;
}

function parseActions(v: unknown): EventAction[] | string | undefined {
  if (v === undefined) return undefined;
  if (!Array.isArray(v) || v.length > MAX_ACTIONS) return "actions 最多 6 个";
  const out: EventAction[] = [];
  for (const a of v) {
    if (!isObj(a) || !str(a.id, MAX_ID_LENGTH) || !str(a.label, MAX_TITLE_LENGTH)) return "action 需要 id 与 label";
    const item: EventAction = { id: a.id, label: a.label };
    if (a.style === "primary" || a.style === "danger") item.style = a.style;
    if (typeof a.url === "string") item.url = a.url;
    out.push(item);
  }
  return out;
}

const SHORTHAND = ["title", "text", "summary", "severity", "status", "url", "feed"];

export function parseEventInput(raw: unknown): Parsed<EventInput> {
  if (!isObj(raw)) return { ok: false, error: "事件必须是 JSON 对象" };
  const kind = raw.kind ?? "event";
  if (!oneOf(KINDS, kind) || kind === "task") return { ok: false, error: "kind 只能是 metric, event, report (task 走 Agent 接口)" };
  let dataRaw = raw.data;
  if (dataRaw === undefined) dataRaw = Object.fromEntries(SHORTHAND.filter((k) => k in raw).map((k) => [k, raw[k]]));
  if (!isObj(dataRaw)) return { ok: false, error: "data 必须是对象" };
  const data = kind === "metric" ? parseMetric(dataRaw) : kind === "report" ? parseReport(dataRaw) : parseEventData(dataRaw);
  if (typeof data === "string") return { ok: false, error: data };
  const actions = parseActions(raw.actions);
  if (typeof actions === "string") return { ok: false, error: actions };
  if (raw.priority !== undefined && !oneOf(PRIORITIES, raw.priority)) return { ok: false, error: "priority 取值错误" };
  for (const k of ["channel", "subject", "dedupeKey", "groupKey"]) {
    if (!optStr(raw[k], MAX_ID_LENGTH)) return { ok: false, error: `${k} 必须是不超过 128 字的字符串` };
  }
  if (raw.to !== undefined && !(Array.isArray(raw.to) && raw.to.length <= MAX_TARGETS && raw.to.every((x) => typeof x === "string"))) {
    return { ok: false, error: "to 必须是字符串数组" };
  }
  const value: EventInput = { kind, data };
  if (typeof raw.channel === "string" && raw.channel) value.channel = raw.channel;
  if (Array.isArray(raw.to) && raw.to.length) value.to = raw.to as string[];
  if (typeof raw.subject === "string" && raw.subject) value.subject = raw.subject;
  if (raw.priority) value.priority = raw.priority as Priority;
  if (typeof raw.dedupeKey === "string" && raw.dedupeKey) value.dedupeKey = raw.dedupeKey;
  if (typeof raw.groupKey === "string" && raw.groupKey) value.groupKey = raw.groupKey;
  if (actions) value.actions = actions;
  if (typeof raw.ttl === "number" && raw.ttl > 0) value.ttl = Math.floor(raw.ttl);
  if (raw.resolved === true) value.resolved = true;
  if (typeof raw.ts === "number" && raw.ts > 0) value.ts = raw.ts;
  return { ok: true, value };
}

// 更新语义: 服务端对同一来源同一 dedupeKey (以及同一任务) 复用 id, 客户端只需 "同 id 覆盖, 否则追加"
export function mergeEnvelope(list: Envelope[], ev: Envelope): Envelope[] {
  const rest = list.filter((x) => x.id !== ev.id);
  if (ev.deleted?.mode === "delete") return rest;
  rest.push(ev);
  return rest.sort((a, b) => a.seq - b.seq);
}

// 事件组: 同一 groupKey 的关联事件, root 为根因 (组内第一条), 规则只为根因提醒
export type EventGroup = {
  key: string;
  root: string;
  title: string;
  priority: Priority;
  ids: string[];
  count: number;
  open: number;
  first: number;
  last: number;
};

// 外部系统的级别文字归一: error/crit/fatal/down 为紧急, warn 为警告, info/ok/up 为信息
export function severityFromText(v: unknown): Severity | undefined {
  if (typeof v !== "string") return undefined;
  const s = v.toLowerCase();
  if ((SEVERITIES as readonly string[]).includes(s)) return s as Severity;
  if (/(err|crit|fatal|down|fail|emerg|alert)/.test(s)) return "critical";
  if (/warn/.test(s)) return "warning";
  if (/(info|ok|up|resolv|success|recover)/.test(s)) return "info";
  return undefined;
}

// 文本消息存成 title = 首行, summary = 全文 (server legacy.ts), 拼回正文时首行不重复; 报告总是标题加全文
export function messageText(kind: string, d: { title?: string; summary?: string }): string {
  if (kind !== "report" && d.summary && d.title && d.summary.startsWith(d.title)) return d.summary.trim();
  return [d.title, d.summary].filter(Boolean).join("\n").trim();
}

// 旧客户端只认文本: 把任何事件压成一行
export function previewOfEnvelope(ev: Envelope): string {
  switch (ev.kind) {
    case "event":
      return ev.data.summary ? `${ev.data.title}: ${ev.data.summary}` : ev.data.title;
    case "report":
      return `[报告] ${ev.data.title}`;
    case "task":
      return `[任务 ${ev.data.state}] ${ev.data.title}`;
    case "metric":
      return Object.entries(ev.data.values).map(([k, v]) => `${k}=${v}`).join(" ");
  }
}
