import type { CloudAgentGroup, CloudQuotaAccount } from "./plugin-cloud-agent";
import { PATH_CLOUD_AGENT_GATEWAY, PATH_CLOUD_AGENT_PROJECTS } from "./plugin-cloud-agent";

// 云 Agent 按账号组织 (#187): 一个账号 = 唯一 id + 邮箱 + 名称, 下面分聊天对话 (kind main) 与项目对话。
// 名称与分组都存在云端 (按邮箱匹配), AIOA 只做引用, 不另存。账号只开放两种操作: 查额度, 随机换一个可用 IP
export const PATH_CLOUD_AGENT_ACCOUNTS = `${PATH_CLOUD_AGENT_GATEWAY}/accounts`;
export const PATH_CLOUD_AGENT_ACCOUNT = `${PATH_CLOUD_AGENT_ACCOUNTS}/{accountId}`;
export const PATH_CLOUD_AGENT_ACCOUNT_QUOTA = `${PATH_CLOUD_AGENT_ACCOUNT}/quota`;
export const PATH_CLOUD_AGENT_ACCOUNT_PROXY = `${PATH_CLOUD_AGENT_ACCOUNT}/proxy`;
export const PATH_CLOUD_AGENT_ACCOUNT_PROXY_ROTATE = `${PATH_CLOUD_AGENT_ACCOUNT_PROXY}/rotate`;
// 新建项目对话: POST 到账号的项目列表
export const PATH_CLOUD_AGENT_ACCOUNT_PROJECTS = PATH_CLOUD_AGENT_PROJECTS;
// 删除一个项目对话 (云端不可恢复)
export const PATH_CLOUD_AGENT_ACCOUNT_PROJECT = `${PATH_CLOUD_AGENT_PROJECTS}/{projectId}`;
// 让云端盯一个会话的实时动态 (思考 / 调用工具等), 结果走事件流 snapshot 的 activity; 不给 projectId 时盯正在工作的那个
export const PATH_CLOUD_AGENT_ACCOUNT_WATCH = `${PATH_CLOUD_AGENT_ACCOUNT}/watch`;
// 发出去的消息与完成情况 (由云端回调更新), 页面拿它显示 "进行中"
export const PATH_CLOUD_AGENT_RUNS = `${PATH_CLOUD_AGENT_GATEWAY}/runs`;

// 没有分组或分组在云端已不存在的账号归到这里; 云端分组 id 必填, 这个分组按需在云端建
export const CLOUD_AGENT_UNGROUPED = "ungrouped";
export const CLOUD_AGENT_UNGROUPED_NAME = "未分组";
// 项目对话里 kind 为 main 的那条就是账号的聊天对话
export const CLOUD_AGENT_MAIN_KIND = "main";
// 发出后这么久还没收到回调就当超时显示 (云端最长等 30 分钟)
export const CLOUD_AGENT_RUN_TIMEOUT_MS = 30 * 60_000;
// runs 接口只给最近这么久内的
export const CLOUD_AGENT_RUN_WINDOW_MS = 24 * 60 * 60_000;
export const CLOUD_AGENT_RUN_LIMIT = 50;

export type CloudAccount = {
  id: string;
  // 登录邮箱 (云端的 handle), 区分账号用; 没有时只有 id
  email: string;
  name: string;
  status: string;
  groupId: string;
  pinned?: boolean;
  lastActivityAt?: number;
  // 云端侧栏里对应的那一项, 直连事件流按它对回账号
  botId?: string;
  // 当前会话与实时动态 (正在工作中), 来自云端快照
  sessionId?: string;
  sessionTitle?: string;
  busy?: boolean;
  activity?: string;
  avatarShape?: string;
  avatarColor?: string;
};
export type CloudAccountList = { groups: CloudAgentGroup[]; accounts: CloudAccount[] };

export type CloudProxy = { mode: string; host?: string; port?: number | null };
export type CloudProxyRotated = { proxy: CloudProxy; probed: number; removed: number };
export type CloudAccountQuota = CloudQuotaAccount;

export type CloudRunStatus = "running" | "done" | "error" | "interrupted" | "timeout";
export type CloudRun = {
  messageId: string;
  accountId?: string;
  projectId?: string;
  agentId?: string;
  // 发出的话的前 80 字
  text: string;
  at: number;
  status: CloudRunStatus;
  doneAt?: number;
  error?: string;
  replyId?: string;
};
