import {
  PATH_CHAT_WORKSPACE,
  PATH_CHAT_WORKSPACE_AGENT,
  PATH_CHAT_WORKSPACE_AGENT_RESET,
  PATH_HXOA,
  PATH_HXOA_BROWSE,
  PATH_HXOA_ONE,
  PATH_HXOA_STATE,
  PATH_HXOA_TOKEN,
  PATH_HXOA_TOKEN_MERGE,
  PATH_HXOA_TOKEN_PROMPT,
  PATH_HXOA_WS,
  PATH_HXOA_WS_HOME,
  PATH_HXOA_WS_ONE,
  PATH_HXOA_WS_TOKENS,
  PATH_MAPPING,
  hxoaAgentWsPath,
  hxoaGrantWsPath,
  type HxoaAgentWsRead,
  mappingScopeKey,
  type AgentSessionReset,
  type ChatWorkspace,
  type HxoaBrowse,
  type HxoaConn,
  type HxoaConnInput,
  type HxoaNewHome,
  type HxoaNewToken,
  type HxoaState,
  type HxoaWsInput,
  type HxoaWsPatch,
  type Mapping,
  type MappingRead,
  type MappingScope,
  type MappingSetInput,
  type WorkspaceRevoke,
  type HxoaProbe,
  HXOA_REACH_TEXT,
  HXOA_REACH_TIMEOUT_MS,
  hxoaReachKnown,
} from "@hx-aioa/protocol";
import { api, fill } from "./auth";

// hxoa 远程管理 (插件 hengxin666.hxoa, 对照安卓 ui/hxoa): 管理令牌只在服务端, 这里只拿名字地址与状态
const json = (method: string, body?: unknown): RequestInit => ({ method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

export const hxoaConns = async (): Promise<HxoaConn[]> => (await api<{ conns: HxoaConn[] }>(PATH_HXOA)).conns ?? [];
export const hxoaAdd = (c: HxoaConnInput) => api<HxoaConn>(PATH_HXOA, json("POST", c));
export const hxoaRemove = (id: string) => api(fill(PATH_HXOA_ONE, id), json("DELETE"));
export const hxoaState = (id: string) => api<HxoaState>(fill(PATH_HXOA_STATE, id));
export const hxoaBrowse = (id: string, path: string) => api<HxoaBrowse>(`${fill(PATH_HXOA_BROWSE, id)}?path=${encodeURIComponent(path)}`);
export const hxoaAddWs = (id: string, w: HxoaWsInput) => api(fill(PATH_HXOA_WS, id), json("POST", w));
export const hxoaPatchWs = (id: string, ws: string, p: HxoaWsPatch) => api(fill(PATH_HXOA_WS_ONE, id, ws), json("PATCH", p));
export const hxoaNewHome = (id: string, ws: string, name: string) => api<HxoaNewHome>(fill(PATH_HXOA_WS_HOME, id, ws), json("POST", { name }));
export const hxoaDropWs = (id: string, ws: string) => api(fill(PATH_HXOA_WS_ONE, id, ws), json("DELETE"));
export const hxoaAddToken = (id: string, ws: string, label: string) => api<HxoaNewToken>(fill(PATH_HXOA_WS_TOKENS, id, ws), json("POST", { label }));
export const hxoaPrompt = async (id: string, tok: string) => (await api<{ prompt: string }>(fill(PATH_HXOA_TOKEN_PROMPT, id, tok))).prompt;
export const hxoaMerge = async (id: string, tok: string) => (await api<{ output: string }>(fill(PATH_HXOA_TOKEN_MERGE, id, tok), json("POST"))).output;
export const hxoaDropToken = (id: string, tok: string) => api(fill(PATH_HXOA_TOKEN, id, tok), json("DELETE"));

// 工作区映射 (#612 P5): 项目 / 域 / 群 对应哪台 hxoa 的哪个工作区; 群信息 "工作区" 段读状态, 吊销, 重置会话
const scopePath = (s: MappingScope) => fill(PATH_MAPPING, mappingScopeKey(s));
// 按 Agent 单独授权 (#749 切片 2): 这个网关账号的外接令牌直授哪些逻辑工作区
export const agentWsRead = (gateway: string, account: string) => api<HxoaAgentWsRead>(hxoaAgentWsPath(gateway, account));
export const agentWsSet = (gateway: string, account: string, keys: string[]) => api<HxoaAgentWsRead>(hxoaAgentWsPath(gateway, account), json("PUT", { keys }));
export const grantWsRead = (id: string) => api<HxoaAgentWsRead>(hxoaGrantWsPath(id));
export const grantWsSet = (id: string, keys: string[]) => api<HxoaAgentWsRead>(hxoaGrantWsPath(id), json("PUT", { keys }));
export const mappingRead = (s: MappingScope) => api<MappingRead>(scopePath(s));
export const mappingSet = async (s: MappingScope, input: MappingSetInput) => (await api<{ mapping: Mapping }>(scopePath(s), json("PUT", input))).mapping;
export const mappingClear = (s: MappingScope) => api<{ ok: boolean }>(scopePath(s), json("DELETE"));
export const chatWorkspace = (channel: string) => api<ChatWorkspace>(fill(PATH_CHAT_WORKSPACE, channel));
export const workspaceRevoke = (channel: string, tok: string) => api<WorkspaceRevoke>(fill(PATH_CHAT_WORKSPACE_AGENT, channel, tok), json("DELETE"));
export const workspaceReset = (channel: string, tok: string) => api<AgentSessionReset>(fill(PATH_CHAT_WORKSPACE_AGENT_RESET, channel, tok), json("POST"));
/** 从这台设备探测公网地址 (no-cors: 只要对面回了 HTTP 就算通, 读不到内容也无妨); DNS, 拒连, 证书, 超时都算不通。 */
export async function hxoaReach(s: Pick<HxoaState, "publicUrl" | "tunnel">): Promise<HxoaProbe> {
  const known = hxoaReachKnown(s);
  if (known) return known;
  const t0 = performance.now();
  try {
    await fetch(s.publicUrl, { mode: "no-cors", cache: "no-store", signal: AbortSignal.timeout(HXOA_REACH_TIMEOUT_MS) });
    return { state: "ok", ms: Math.round(performance.now() - t0) };
  } catch (e) {
    const timeout = e instanceof DOMException && e.name === "TimeoutError";
    return { state: "bad", detail: timeout ? `${HXOA_REACH_TEXT.timeout} (${s.publicUrl})` : `${s.publicUrl}: ${e instanceof Error ? e.message : String(e)}` };
  }
}
