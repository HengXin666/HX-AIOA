import type { Priority } from "./constants";
import type { Envelope } from "./event";
import type { Space } from "./space";
import {
  parseAgentInfo,
  parseTaskOp,
  parseUserAction,
  type AgentInfo,
  type AgentStatus,
  type TaskOp,
  type TaskLogEntry,
  type TaskSnapshot,
  type UserAction,
  type UserActionInput,
} from "./task";
import type { UserPublic } from "./api";
import type { ChatAgentMe } from "./presence";
import type { Compat } from "./compat";
import type { PromptsFrame } from "./prompts";
import type { SpecModelsFrame } from "./spec-model";
import { TURN_FRAME, TURN_GONE_FRAME, type TurnFrame, type TurnGoneFrame } from "./live-turn";
import { CA_REPLY_FRAME } from "./plugin-cloud-agent";
import type { MentionDelivery } from "./ctx";

// v1 流 (/api/v1/stream) 在旧帧之外新增的帧
export type ActFrame = { t: "act" } & UserActionInput;
export type OverviewRequestFrame = { t: "overview" };
export type TaskOpFrame = { t: "task" } & TaskOp;
export type AgentHelloFrame = { t: "agent_hello"; agent: AgentInfo };
export type ActAckFrame = { t: "act_ack"; aid: string };
export type StreamClientFrame = ActFrame | OverviewRequestFrame | TaskOpFrame | AgentHelloFrame | ActAckFrame;

export type EvFrame = { t: "ev"; ev: Envelope };
export type TaskFrame = { t: "task"; task: TaskSnapshot };
export type ActDeliverFrame = { t: "act"; action: UserAction };
export type ActOkFrame = { t: "act_ok"; aid: string; state: "queued" | "delivered" | "duplicate" };
export type SpaceUpdateFrame = { t: "space_update"; id: string; space?: Space; deleted?: boolean };
export type SettingsFrame = { t: "settings"; settings: Record<string, unknown> };
// 任务对话与执行历史的增量, 进入任务详情页的客户端据此追加
export type TaskLogFrame = { t: "task_log"; taskId: string; entry: TaskLogEntry };
// Agent 上下线或注册信息变化时广播给客户端 (整份)
export type AgentsFrame = { t: "agents"; agents: AgentStatus[] };
export type ProbeConfig = {
  idleSampleMs?: number;
  liveIntervalMs?: number;
  alerts?: Record<string, number>;
};
export type ProbeConfigFrame = { t: "probe_config"; subject: string; config: ProbeConfig };

// 推送代替轮询 (#1169): 只新增帧类型, 老端不认就忽略, 旧的 HTTP 读接口都留着
// @ 投递状态变了: 服务端按切点 agent.mention.status 算好这一条, 只推给发这条消息的人
export const MENTION_STATUS_FRAME = "mention_status";
export type MentionStatusFrame = { t: typeof MENTION_STATUS_FRAME; channel: string; seq: number; item: MentionDelivery };
// 外接令牌的接入进度变了 (接入链接第一次被读取): 只推给颁发人, 接入窗口据此重读授权
export const CTX_GRANT_FRAME = "ctx_grant";
export type CtxGrantFrame = { t: typeof CTX_GRANT_FRAME; id: string };
// hxoad 推来的在线与进度有变化 (心跳内容变了, 令牌事件): 开着映射到这条接入的群信息 "工作区" 段重取一次
export const WORKSPACE_UPDATE_FRAME = "workspace_update";
export type WorkspaceUpdateFrame = { t: typeof WORKSPACE_UPDATE_FRAME; conn: string };
// 安卓后台安静 (#2224, 议题 #31769): :link 没有界面绑着时建连带 quiet=1, 中途发 quiet 帧切换; 服务端不给安静连接发只给界面画的流式帧
// (界面回前台由重读正在看的群与重连补取兜回), 消息, 任务, 回执, 表情, 群资料照发, 不断连
export const QUERY_QUIET = "quiet";
export const QUIET_FRAME = "quiet";
export type QuietFrame = { t: typeof QUIET_FRAME; on: boolean };
export const QUIET_DROP_FRAMES: readonly string[] = [TURN_FRAME, TURN_GONE_FRAME, "hosts", MENTION_STATUS_FRAME, WORKSPACE_UPDATE_FRAME, CA_REPLY_FRAME];
/** 安静连接跳不跳过这一帧。 */
export const quietDrops = (frame: unknown): boolean => QUIET_DROP_FRAMES.includes(String((frame as { t?: unknown } | null)?.t));

export type OverviewItem = { ev: Envelope; count: number; ids: string[] };
export type Overview = { layers: Record<Priority, OverviewItem[]>; tasks: TaskSnapshot[]; generatedAt: number };
export type OverviewFrame = { t: "overview"; overview: Overview };

export type StreamWelcome = {
  t: "welcome";
  head: number;
  v: number;
  now: number;
  user?: UserPublic;
  session?: string;
  // 当前账号 id, 与消息的 by 比较判断是不是自己发的 (用母号 token 连接时是母号 id)
  uid?: string;
  role: "client" | "agent" | "probe" | "chat";
  // role=chat: 这把 key 对应的云 Agent
  me?: ChatAgentMe;
  // 断线太久 (since 早于已清理的墓碑) 时为 true: 本地 seq < floor 的缓存可能漏了删除, 应丢掉后重拉
  resync?: boolean;
  floor?: number;
  // 重连补拉被截断 (#531): since 之后的消息超过补拉上限 (500 条), 只补了最早的 500 条; 客户端应把已加载的会话标未同步并重拉。旧客户端忽略
  trunc?: boolean;
  // 客户端带了协议版本 (pv) 时给出握手档位
  compat?: Compat;
};

export type StreamServerFrame =
  | EvFrame
  | TaskFrame
  | ActDeliverFrame
  | ActOkFrame
  | SpaceUpdateFrame
  | SettingsFrame
  | ProbeConfigFrame
  | OverviewFrame
  | AgentsFrame
  | TaskLogFrame
  | PromptsFrame
  | SpecModelsFrame
  | MentionStatusFrame
  | CtxGrantFrame
  | WorkspaceUpdateFrame
  | TurnFrame
  | TurnGoneFrame
  | StreamWelcome;

export function parseStreamFrame(data: Record<string, unknown>): StreamClientFrame | string | null {
  switch (data.t) {
    case "act": {
      const a = parseUserAction(data);
      return typeof a === "string" ? a : { t: "act", ...a };
    }
    case "overview":
      return { t: "overview" };
    case "task": {
      const op = parseTaskOp(data);
      return typeof op === "string" ? op : { t: "task", ...op };
    }
    case "agent_hello": {
      const info = parseAgentInfo(data.agent);
      return typeof info === "string" ? info : { t: "agent_hello", agent: info };
    }
    case "act_ack":
      return typeof data.aid === "string" ? { t: "act_ack", aid: data.aid } : "act_ack 需要 aid";
    default:
      return null;
  }
}
