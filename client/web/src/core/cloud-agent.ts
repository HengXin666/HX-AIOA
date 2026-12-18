import {
  PATH_CLOUD_AGENT_ACCOUNT,
  PATH_CLOUD_AGENT_ACCOUNT_PROJECTS,
  PATH_CLOUD_AGENT_ACCOUNT_PROXY,
  PATH_CLOUD_AGENT_ACCOUNT_PROXY_ROTATE,
  PATH_CLOUD_AGENT_ACCOUNT_PROJECT,
  PATH_CLOUD_AGENT_ACCOUNT_WATCH,
  PATH_CLOUD_AGENT_ACCOUNT_QUOTA,
  PATH_CLOUD_AGENT_ACCOUNTS,
  PATH_CLOUD_AGENT_GROUP,
  PATH_CLOUD_AGENT_GROUPS,
  PATH_CLOUD_AGENT_RUNS,
  PATH_CLOUD_AGENT_STOP,
  type CloudAgentStopped,
  type CloudAccount,
  type CloudAccountList,
  type CloudAccountQuota,
  type CloudAgentGroup,
  type CloudProxy,
  type CloudProxyRotated,
  type CloudRun,
  PATH_CLOUD_AGENT_AGENT,
  PATH_CLOUD_AGENT_DIRECT,
  PATH_CLOUD_AGENT_GATEWAY,
  PATH_CLOUD_AGENT_GATEWAYS,
  PATH_CLOUD_AGENT_HEALTH,
  PATH_CLOUD_AGENT_MESSAGES,
  PATH_CLOUD_AGENT_NOTIFY,
  PATH_CLOUD_AGENT_PROJECT_MESSAGES,
  QUERY_CLOUD_AGENT_BEFORE,
  PATH_CLOUD_AGENT_PROJECTS,
  PATH_CLOUD_AGENT_QUOTA,
  PATH_CLOUD_AGENT_REPLY,
  PATH_CLOUD_AGENT_WATCH,
  PATH_CLOUD_AGENT_WATCHES,
  PATH_CLOUD_AGENT_WORKSPACE,
  type CloudAgent,
  type CloudAgentAgentPatch,
  type CloudAgentDirect,
  type CloudAgentGateway,
  type CloudAgentGatewayInput,
  type CloudAgentNotify,
  type CloudAgentProject,
  type CloudAgentReply,
  type CloudAgentSent,
  type CloudAgentWatch,
  type CloudAgentWorkspace,
  type CloudMessage,
  type CloudMessagePage,
  type CloudQuotaReport,
} from "@hx-aioa/protocol";
import { api, fill } from "./auth";

// 云 Agent 网关 (插件 hengxin666.cloud-agent, #187, 对照安卓 ui/cloudagent): 访问令牌只在服务端, 这里只拿名字, 地址与转发结果
export type CloudTarget = { gateway: string; agentId: string; accountId?: string; projectId?: string };

const json = (method: string, body?: unknown): RequestInit => ({ method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const query = (q: Record<string, string | number | undefined>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== "") s.set(k, String(v));
  const out = s.toString();
  return out ? `?${out}` : "";
};

export const caGateways = async (health = false): Promise<CloudAgentGateway[]> =>
  (await api<{ gateways: CloudAgentGateway[] }>(`${PATH_CLOUD_AGENT_GATEWAYS}${health ? "?health=1" : ""}`)).gateways ?? [];
export const caAddGateway = (g: CloudAgentGatewayInput) => api<CloudAgentGateway>(PATH_CLOUD_AGENT_GATEWAYS, json("POST", g));
export const caRenameGateway = (id: string, name: string) => api(fill(PATH_CLOUD_AGENT_GATEWAY, id), json("PATCH", { name }));
export const caDropGateway = (id: string) => api(fill(PATH_CLOUD_AGENT_GATEWAY, id), json("DELETE"));
// 后台提醒 (Webhook): 打开或关闭这条接入的云端回调
export const caNotify = (id: string, enabled: boolean): Promise<CloudAgentNotify> => api<CloudAgentNotify>(fill(PATH_CLOUD_AGENT_NOTIFY, id), json("POST", { enabled }));
// 直连远端事件流用的地址与令牌 (#187), 只放内存
export const caDirect = (id: string) => api<CloudAgentDirect>(fill(PATH_CLOUD_AGENT_DIRECT, id));
export const caHealth = (id: string) => api<{ ok: boolean; version?: string }>(fill(PATH_CLOUD_AGENT_HEALTH, id));
export const caWorkspace = (id: string) => api<CloudAgentWorkspace>(fill(PATH_CLOUD_AGENT_WORKSPACE, id));
export const caQuota = (id: string) => api<CloudQuotaReport>(fill(PATH_CLOUD_AGENT_QUOTA, id));
export const caPatchAgent = (id: string, agentId: string, p: CloudAgentAgentPatch) => api<CloudAgent>(fill(PATH_CLOUD_AGENT_AGENT, id, agentId), json("PATCH", p));
export const caProjects = async (id: string, accountId: string): Promise<CloudAgentProject[]> =>
  (await api<{ projects: CloudAgentProject[] }>(fill(PATH_CLOUD_AGENT_PROJECTS, id, accountId))).projects ?? [];

/** 取一个会话的消息: 给了 projectId 就取那个会话, 否则取 Agent 当前的。 */
export async function caMessages(t: CloudTarget, limit?: number): Promise<CloudMessage[]> {
  const path =
    t.accountId && t.projectId
      ? fill(PATH_CLOUD_AGENT_PROJECT_MESSAGES, t.gateway, t.accountId, t.projectId) + query({ limit })
      : fill(PATH_CLOUD_AGENT_MESSAGES, t.gateway, t.agentId) + query({ limit });
  return (await api<{ messages: CloudMessage[] }>(path)).messages ?? [];
}

/** 发消息; 回复由调用方拿 messageId 轮询 reply 接口。 */
export function caSend(t: CloudTarget, text: string): Promise<CloudAgentSent> {
  if (t.accountId && t.projectId) {
    return api<CloudAgentSent>(fill(PATH_CLOUD_AGENT_PROJECT_MESSAGES, t.gateway, t.accountId, t.projectId), json("POST", { text }));
  }
  return api<CloudAgentSent>(fill(PATH_CLOUD_AGENT_MESSAGES, t.gateway, t.agentId), json("POST", { text }));
}

export const caReply = (t: CloudTarget, messageId: string) =>
  api<CloudAgentReply>(fill(PATH_CLOUD_AGENT_REPLY, t.gateway, t.agentId) + query({ messageId, accountId: t.accountId, projectId: t.projectId }));
export const caWatches = async (): Promise<CloudAgentWatch[]> => (await api<{ watches: CloudAgentWatch[] }>(PATH_CLOUD_AGENT_WATCHES)).watches ?? [];
export const caDropWatch = (watchId: string) => api(fill(PATH_CLOUD_AGENT_WATCH, watchId), json("DELETE"));

// 按账号 (#187): 名称与分组写回云端; 账号只有查额度与换 IP 两种操作
export type ChatTarget = { gateway: string; accountId: string; projectId: string };
export const caAccounts = (id: string) => api<CloudAccountList>(fill(PATH_CLOUD_AGENT_ACCOUNTS, id));
export const caPatchAccount = (id: string, accountId: string, p: CloudAgentAgentPatch) => api<CloudAccount>(fill(PATH_CLOUD_AGENT_ACCOUNT, id, accountId), json("PATCH", p));
export const caAccountQuota = (id: string, accountId: string) => api<CloudAccountQuota>(fill(PATH_CLOUD_AGENT_ACCOUNT_QUOTA, id, accountId));
export const caProxy = async (id: string, accountId: string): Promise<CloudProxy> => (await api<{ proxy: CloudProxy }>(fill(PATH_CLOUD_AGENT_ACCOUNT_PROXY, id, accountId))).proxy;
export const caRotateProxy = (id: string, accountId: string) => api<CloudProxyRotated>(fill(PATH_CLOUD_AGENT_ACCOUNT_PROXY_ROTATE, id, accountId), json("POST", {}));
export const caDeleteProject = (id: string, accountId: string, projectId: string) => api<{ deleted: true }>(fill(PATH_CLOUD_AGENT_ACCOUNT_PROJECT, id, accountId, projectId), { method: "DELETE" });
export const caWatch = (id: string, accountId: string, projectId?: string) =>
  api<{ watching: boolean; projectId?: string }>(fill(PATH_CLOUD_AGENT_ACCOUNT_WATCH, id, accountId), json("POST", projectId ? { projectId } : {}));
export const caNewProject = (id: string, accountId: string, title?: string) => api<CloudAgentProject>(fill(PATH_CLOUD_AGENT_ACCOUNT_PROJECTS, id, accountId), json("POST", title ? { title } : {}));
export const caRuns = async (id: string): Promise<CloudRun[]> => (await api<{ runs: CloudRun[] }>(fill(PATH_CLOUD_AGENT_RUNS, id))).runs ?? [];
export const caAddGroup = (id: string, name: string) => api<CloudAgentGroup>(fill(PATH_CLOUD_AGENT_GROUPS, id), json("POST", { name }));
/** 新建分组, 给了账号就把它移进去 (#741, 从账号菜单新建时) */
export const caAddGroupWith = async (id: string, name: string, accountId?: string): Promise<CloudAgentGroup> => {
  const g = await caAddGroup(id, name);
  if (accountId) await caPatchAccount(id, accountId, { groupId: g.id });
  return g;
};
export const caRenameGroup = (id: string, groupId: string, name: string) => api(fill(PATH_CLOUD_AGENT_GROUP, id, groupId), json("PATCH", { name }));
// 分组折叠跨设备同步 ("未分组" 服务端只回 ok, 不写回云端)
export const caCollapseGroup = (id: string, groupId: string, collapsed: boolean) => api(fill(PATH_CLOUD_AGENT_GROUP, id, groupId), json("PATCH", { collapsed }));
// 停止会话正在跑的回复; 云端不支持时 { ok: false, unsupported: true }, 调用方只停本地
export const caStop = (t: ChatTarget) => api<CloudAgentStopped>(fill(PATH_CLOUD_AGENT_STOP, t.gateway, t.accountId, t.projectId), json("POST", {}));
export const caDropGroup = (id: string, groupId: string) => api(fill(PATH_CLOUD_AGENT_GROUP, id, groupId), json("DELETE"));
// 一页会话消息; before 是上一页的 nextBefore (往前翻)
export const caChatPage = (t: ChatTarget, limit: number, before?: string) =>
  api<CloudMessagePage>(fill(PATH_CLOUD_AGENT_PROJECT_MESSAGES, t.gateway, t.accountId, t.projectId) + query({ limit, [QUERY_CLOUD_AGENT_BEFORE]: before }));
export const caChatMessages = (t: ChatTarget, limit?: number) => caMessages({ gateway: t.gateway, agentId: "", accountId: t.accountId, projectId: t.projectId }, limit);
export const caChatSend = (t: ChatTarget, text: string) => caSend({ gateway: t.gateway, agentId: "", accountId: t.accountId, projectId: t.projectId }, text);
