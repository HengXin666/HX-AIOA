export const PROTOCOL_VERSION = 2;

export * from "./v1/constants";
export * from "./v1/event";
export * from "./v1/live";
export * from "./v1/sense";
export * from "./v1/feed";
export * from "./v1/feed-tags";
export * from "./v1/feed-signal";
export * from "./v1/feed-flow";
export * from "./v1/feed-refill";
export * from "./v1/feed-rel";
export * from "./v1/feed-home";
export * from "./v1/prompts";
export * from "./v1/task";
export * from "./v1/space";
export * from "./v1/space-layout";
export * from "./v1/home-tabs";
export * from "./v1/agent-tree";
export * from "./v1/metric-fields";
export * from "./v1/rule";
export * from "./v1/frames";
export * from "./v1/api";
export * from "./v1/source";
export * from "./v1/paths";
export * from "./v1/cf-usage";
export * from "./v1/deploy";
export * from "./v1/github";
export * from "./v1/chat";
export * from "./v1/gif-decode";
export * from "./v1/gif-encode";
export * from "./v1/gif-crop";
export * from "./v1/chat-ext";
export * from "./v1/chat-rules";
export * from "./v1/msg-card-run";
export * from "./v1/turn-verbs";
export * from "./v1/turn-run";
export * from "./v1/text-mentions";
export * from "./v1/msg-conv";
export * from "./v1/run-digest";
export * from "./v1/run-fold";
export * from "./v1/run-stream";
export * from "./v1/turn-layout";
export * from "./v1/topic";
export * from "./v1/topic-tree";
export * from "./v1/need-me";
export * from "./v1/converge";
export * from "./v1/converge-migrate";
export * from "./v1/topic-fields";
export * from "./v1/binding";
export * from "./v1/binding-ledger";
export * from "./v1/topic-ref";
export * from "./v1/ext-link";
export * from "./v1/aop";
export * from "./v1/ops";
export * from "./v1/room";
export * from "./v1/projects";
export * from "./v1/lane";
export * from "./v1/files";
export * from "./v1/drive";
export * from "./v1/plugin";
export * from "./v1/gh";
export * from "./v1/plugin-v2";
export * from "./v1/theme";
export * from "./v1/plugin-theme";
export * from "./v1/plugin-theme-index";
export * from "./v1/theme-resolve";
export * from "./v1/plugin-check";
export * from "./v1/client-caps";
export * from "./v1/plugin-clients";
export * from "./v1/manifest-check";
export * from "./v1/plugin-api";
export * from "./v1/plugin-trust";
export * from "./v1/plugin-show";
export * from "./v1/plugin-share";
export * from "./v1/plugin-todo";
export * from "./v1/todo-board";
export * from "./v1/todo-board-model";
export * from "./v1/todo-board-view";
export * from "./v1/todo-item-model";
export * from "./v1/todo-item-view";
export * from "./v1/todo-list-view";
export * from "./v1/todo-ledger";
export * from "./v1/todo-next";
export * from "./v1/todo-review";
export * from "./v1/todo-review-view";
export * from "./v1/codereview-diff";
export * from "./v1/plugin-hxoa";
export * from "./v1/plugin-hxoa-pick";
export * from "./v1/plugin-hxoa-activity";
export * from "./v1/plugin-hxoa-push";
export * from "./v1/plugin-hxoa-dispatch";
export * from "./v1/overview-token";
export * from "./v1/github-direct";
export * from "./v1/mapping";
export * from "./v1/repo";
export * from "./v1/progress-card";
export * from "./v1/progress-digest";
export * from "./v1/topic-agents";
export * from "./v1/plugin-kit";
export * from "./v1/plugin-metro";
export * from "./v1/plugin-bgm";
export * from "./v1/plugin-mail";
export * from "./v1/codereview";
export * from "./v1/codereview-submit";
export * from "./v1/codereview-fp";
export * from "./v1/codereview-gate";
export * from "./v1/codereview-text";
export * from "./v1/codereview-step";
export * from "./v1/codereview-interdiff";
export * from "./v1/vcs-pr";
export * from "./v1/plugin-page-dedupe";
export * from "./v1/plugin-view";
export * from "./v1/plugin-actions";
export * from "./v1/plugin-view-fetch";
export * from "./v1/plugin-view-flow";
export * from "./v1/plugin-view-ext";
export * from "./v1/plugin-view-patch";
export * from "./v1/plugin-view-media";
export * from "./v1/plugin-view-compat";
export * from "./v1/plugin-view-v113";
export * from "./v1/plugin-view-v113-down";
export * from "./v1/plugin-view-bars";
export * from "./v1/plugin-view-heat";
export * from "./v1/plugin-view-kanban";
export * from "./v1/flow-layout";
export * from "./v1/flow-graph";
export * from "./v1/plugin-view-lint";
export * from "./v1/ui-kit";
export * from "./v1/sender-look";
export * from "./v1/ui-slots";
export * from "./v1/host-pages";
export * from "./v1/plugin-cloud-agent";
export * from "./v1/plugin-cloud-agent-account";
export * from "./v1/plugin-cloud-agent-media";
export * from "./v1/plugin-cloud-agent-registry";
export * from "./v1/cloud-agent-shape";
export * from "./v1/agents-rows";
export * from "./v1/agents-book";
export * from "./v1/agents-mirror";
export * from "./v1/plugin-l2a";
export * from "./v1/plugin-tenancy";
export * from "./v1/plugin-market";
export * from "./v1/probe-update";
export * from "./v1/semver";
export * from "./v1/mail";
export * from "./v1/mail-rules";
export * from "./v1/mail-clean";
export * from "./v1/mail-extract";
export * from "./v1/mail-otp";
export * from "./v1/translate";
export * from "./v1/term";
export * from "./v1/term-fs";
export * from "./v1/term-docker";
export * from "./v1/presence";
export * from "./v1/agent-skill";
export * from "./v1/agent-lifecycle";
export * from "./v1/agent-access";
export * from "./v1/agent-kinds";
export * from "./v1/agent-adapter";
export * from "./v1/agent-adapter-hark";
export * from "./v1/agent-adapters";
export * from "./v1/agent-face";
export * from "./v1/avatar";
export * from "./v1/agent-connect";
export * from "./v1/push-bot";
export * from "./v1/connect-prompt";
export * from "./v1/spec-model";
export * from "./v1/trigger";
export * from "./v1/agent-plan";
export * from "./v1/compat";
export * from "./v1/webpush";
export * from "./v1/nav";
export * from "./v1/agent-gui";
export * from "./v1/ctx";
export * from "./v1/turn-state";
export * from "./v1/turn-work";
export * from "./v1/turn-nudge";
export * from "./v1/gateway-hop";
export * from "./v1/ctx-renew";
export * from "./v1/mention-batch";
export * from "./v1/gateway-online";
export * from "./v1/msg-reveal";
export * from "./v1/agent-board";
export * from "./v1/global-progress";
export * from "./v1/agent-handoff";
export * from "./v1/thread";
export * from "./v1/thread-flow";
export * from "./v1/thread-fold";
export * from "./v1/thread-writeback";
export * from "./v1/agent-replace";
export * from "./v1/kb";
export * from "./v1/agent-quota";
export * from "./v1/agent-pick";
export * from "./v1/agent-pool";
export * from "./v1/agent-swap";
export * from "./v1/dispatch-fail";
export * from "./v1/agent-local";
export * from "./v1/turn-gate";
export * from "./v1/ws-ready";
export * from "./v1/idle-watch";
export * from "./v1/advance";
export * from "./v1/hub-detect";
export * from "./v1/reaction";
export * from "./v1/poll";
export * from "./v1/edit";
export * from "./v1/msg-pin";
export * from "./v1/inherit";
export * from "./v1/shared-context";
export * from "./v1/scoped-files";
export * from "./v1/agent-line";
export * from "./v1/thread-multi";
export * from "./v1/thread-view";
export * from "./v1/ctx-bridges";
export * from "./v1/ctx-reconnect";
export * from "./v1/dispatch-stats";
export * from "./v1/handoff-quant";
export * from "./v1/turn-receipt";
export * from "./v1/quant";
export * from "./v1/live-turn";
export * from "./v1/ctx-filter";
export * from "./v1/ctx-stream";
export * from "./v1/ctx-relay";
export * from "./v1/ctx-e2e";
export * from "./v1/ctx-msg";
export * from "./v1/ctx-render";
export * from "./v1/ctx-turn";
export * from "./v1/forward-told";
export * from "./v1/workflow";
export * from "./v1/release-notes";
import { parseTermFrame, type TermFrame } from "./v1/term";
import { FS_FRAME_PREFIX, parseFsFrame, type FsFrame } from "./v1/term-fs";
import { DK_FRAME_PREFIX, parseDkFrame, type DkFrame } from "./v1/term-docker";
import { parseAgFrame, parseAgHostInfo, type AgHostInfo, type AgInFrame, type AgOutFrame } from "./v1/agent-gui";
import { parseTyping, type TypingFrame } from "./v1/presence";
import { parseProbeUpdateStatus, type ProbeUpdateStatusFrame } from "./v1/probe-update";
import { parseBundle, parseMentions, type BundleRequest } from "./v1/chat-ext";
import { QUIET_FRAME, type QuietFrame } from "./v1/frames";

export const PING_TEXT = "ping";
export const PONG_TEXT = "pong";

export const WS_PATH = "/ws";
export const API_SEND_PATH = "/api/send";
export const API_MESSAGES_PATH = "/api/messages";
export const HEALTH_PATH = "/health";

export const QUERY_TOKEN = "token";
export const QUERY_DEVICE = "device";
export const QUERY_SINCE = "since";
export const QUERY_LIMIT = "limit";

export const ANDROID_DEVICE_PREFIX = "android";
export const PROBE_DEVICE_PREFIX = "probe";
// 人发的消息: source.id = "user:<账号 id>", source.type = "user", name 为账号昵称; 设备 id 不再当来源
export const USER_SOURCE_PREFIX = "user:";
export const SOURCE_TYPE_USER = "user";

// 有人在看时探针推点的间隔; 每帧算一次 DO 请求, 30 秒一帧即每台每小时 120 次 (#1427, 原 5 秒 720 次); 探针按 demand 帧的 intervalMs 推, 不用重装
export const METRIC_LIVE_INTERVAL_MS = 30_000;
export const MAX_SUBJECTS = 64;
export const MAX_METRIC_POINTS = 1440;
// 主机卡片快照间隔: 探针连上时发一次, 之后每 10 分钟一次
export const HOST_SNAPSHOT_MS = 600_000;
const MAX_HOST_TEXT = 128;
const AG_FRAME_PREFIX = "ag_";

export type TextBody = { kind: "text"; text: string };
export type Body = TextBody;

// reply / fwd 为被引用 / 被转发消息的 seq, channel 为目标群 (不写为备忘)
// file: 已上传文件的 id, 作为这条消息的附件; mentions: @ 的人 (#131); bundle: 合并转发 (#132)
// topic: 发进议题 (#830, 议题根 seq)
export type SendFrame = { t: "send"; cid: string; body: Body; reply?: number; fwd?: number; channel?: string; file?: string; mentions?: string[]; bundle?: BundleRequest; topic?: number };
export type AckFrame = { t: "ack"; seq: number };
export type RegFrame = { t: "reg"; pushToken: string };
// 懒更新指标: 客户端声明在看哪些主体, 探针声明能提供哪些主体, 服务端只在有人看时向探针要数据
export type WatchFrame = { t: "watch"; subjects: string[] };
export type OfferFrame = { t: "offer"; subjects: string[] };
export type MetricPoint = { ts: number; values: Record<string, number> };
export type MetricFrame = { t: "metric"; subject: string; points: MetricPoint[]; history?: boolean };
// 主机卡片: 服务端只放在探针那条连接的 attachment 里 (休眠也在), 不落库; 断开时记一行离线快照
export type HostInfo = {
  hostname?: string;
  ip?: string;
  os?: string;
  arch?: string;
  cores?: number;
  memTotal?: number;
  diskTotal?: number;
  bootAt?: number;
  shell?: boolean;
  agent?: AgHostInfo;
  pv?: number;
};
// 探针版本 (#184): tools/probe.mjs 的 PROBE_VERSION 要与它同步; 卡片上 pv 小于它就提示可更新, 没有 pv 是更早的探针 (不认远程更新, 要重装一次)
export const PROBE_VERSION = 21;
// 服务端让探针自更新: 探针重新下载自己的文件后退出, 由 systemd 拉起 (没有 systemd 时自己再起一个)
export type ProbeUpdateFrame = { t: "probe_update" };
// beats: 心跳条, 从旧到新每格一个字符 (g 正常, y 延迟大, r 失联, n 无数据), 最后一格截至 beatsAt
export type HostFrame = { t: "host"; subject: string; info: HostInfo; last?: MetricPoint; avail?: number; beats?: string; beatsAt?: number };
// auto: 主人开了探针自动更新 (Hub 填, 探针不报)
export type HostCard = { subject: string; online: boolean; seen: number; info: HostInfo; last?: MetricPoint; avail?: number; beats?: string; beatsAt?: number; auto?: boolean };
export const BEAT_SLOTS = 60;
export const BEAT_SLOT_MS = 24 * 60_000;
const BEATS_RE = /^[gyrn]{1,96}$/;
export type ClientFrame = SendFrame | AckFrame | RegFrame | WatchFrame | OfferFrame | MetricFrame | HostFrame | TermFrame | FsFrame | DkFrame | TypingFrame | AgInFrame | ProbeUpdateStatusFrame | QuietFrame;

export type WelcomeFrame = { t: "welcome"; head: number };
export type MsgFrame = {
  t: "msg";
  seq: number;
  ts: number;
  src: string;
  body: Body;
  cid?: string;
};
export type SentFrame = { t: "sent"; cid: string; seq: number; ts: number };
export type ErrFrame = { t: "err"; code: string; text: string; aid?: string };
export type ProbesFrame = { t: "probes"; subjects: string[] };
export type DemandFrame = { t: "demand"; subjects: string[]; intervalMs: number };
export type HostsFrame = { t: "hosts"; hosts: HostCard[] };
export type ServerFrame = WelcomeFrame | MsgFrame | SentFrame | ErrFrame | DemandFrame | MetricFrame | ProbesFrame | HostsFrame | AgOutFrame | ProbeUpdateFrame | ProbeUpdateStatusFrame;

export type SendRequest = { src?: string; body: Body };
export type SendResult = { seq: number; ts: number };

export function isBody(value: unknown): value is Body {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return v.kind === "text" && typeof v.text === "string";
}

export function parseClientFrame(raw: string): ClientFrame | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== "object" || data === null) return null;
  const f = data as Record<string, unknown>;
  switch (f.t) {
    case "send": {
      if (typeof f.cid !== "string" || !isBody(f.body)) return null;
      const mentions = parseMentions(f.mentions);
      const bundle = parseBundle(f.bundle);
      return {
        t: "send",
        cid: f.cid,
        body: f.body,
        ...(typeof f.reply === "number" ? { reply: f.reply } : {}),
        ...(typeof f.fwd === "number" ? { fwd: f.fwd } : {}),
        ...(typeof f.channel === "string" && f.channel ? { channel: f.channel } : {}),
        ...(typeof f.file === "string" && f.file ? { file: f.file } : {}),
        ...(mentions ? { mentions } : {}),
        ...(bundle ? { bundle } : {}),
        ...(typeof f.topic === "number" && Number.isSafeInteger(f.topic) && f.topic > 0 ? { topic: f.topic } : {}),
      };
    }
    case "ack":
      return typeof f.seq === "number" ? { t: "ack", seq: f.seq } : null;
    case "reg":
      return typeof f.pushToken === "string" ? { t: "reg", pushToken: f.pushToken } : null;
    case "watch":
    case "offer":
      return isSubjects(f.subjects) ? { t: f.t, subjects: f.subjects } : null;
    case "metric":
      return typeof f.subject === "string" && isPoints(f.points) ? { t: "metric", subject: f.subject, points: f.points, history: f.history === true } : null;
    case "host":
      return parseHost(f);
    case "probe_update_status":
      return parseProbeUpdateStatus(f);
    case "typing":
      return parseTyping(f);
    case QUIET_FRAME:
      return typeof f.on === "boolean" ? { t: QUIET_FRAME, on: f.on } : null;
    default:
      if (typeof f.t === "string" && f.t.startsWith(AG_FRAME_PREFIX)) return parseAgFrame(f);
      if (typeof f.t === "string" && f.t.startsWith(DK_FRAME_PREFIX)) return parseDkFrame(f);
      return typeof f.t === "string" && f.t.startsWith(FS_FRAME_PREFIX) ? parseFsFrame(f) : parseTermFrame(f);
  }
}

const HOST_TEXT_KEYS = ["hostname", "ip", "os", "arch"] as const;
const HOST_NUM_KEYS = ["cores", "memTotal", "diskTotal", "bootAt", "pv"] as const;

// 只收认识的字段, 文本截断, 保证 attachment 不超限
function parseHost(f: Record<string, unknown>): HostFrame | null {
  if (typeof f.subject !== "string" || typeof f.info !== "object" || f.info === null) return null;
  const raw = f.info as Record<string, unknown>;
  const info: HostInfo = {};
  for (const k of HOST_TEXT_KEYS) if (typeof raw[k] === "string") info[k] = (raw[k] as string).slice(0, MAX_HOST_TEXT);
  for (const k of HOST_NUM_KEYS) if (typeof raw[k] === "number" && Number.isFinite(raw[k])) info[k] = raw[k] as number;
  if (raw.shell === true) info.shell = true;
  const agent = raw.agent === undefined ? null : parseAgHostInfo(raw.agent);
  if (agent) info.agent = agent;
  const out: HostFrame = { t: "host", subject: f.subject, info };
  if (f.last !== undefined && isPoints([f.last])) out.last = f.last as MetricPoint;
  if (typeof f.avail === "number" && f.avail >= 0 && f.avail <= 100) out.avail = f.avail;
  if (typeof f.beats === "string" && BEATS_RE.test(f.beats) && typeof f.beatsAt === "number" && Number.isFinite(f.beatsAt)) {
    out.beats = f.beats;
    out.beatsAt = f.beatsAt;
  }
  return out;
}

function isSubjects(v: unknown): v is string[] {
  return Array.isArray(v) && v.length <= MAX_SUBJECTS && v.every((s) => typeof s === "string");
}

function isPoints(v: unknown): v is MetricPoint[] {
  if (!Array.isArray(v) || v.length > MAX_METRIC_POINTS) return false;
  return v.every((p) => {
    if (typeof p !== "object" || p === null) return false;
    const { ts, values } = p as Record<string, unknown>;
    if (typeof ts !== "number" || typeof values !== "object" || values === null) return false;
    return Object.values(values).every((x) => typeof x === "number");
  });
}

export function previewOf(body: Body): string {
  return body.text;
}
export * from "./v1/notice";
export * from "./v1/api-fail";
export * from "./v1/cloud-agent-msg";
export * from "./v1/cloud-agent-tool";
export * from "./v1/cloud-agent-meta";
export * from "./v1/cloud-agent-direct";
export * from "./v1/cloud-agent-runs";
