import { bareMessageId } from "@hx-aioa/protocol";
import type { CloudAgentStreamEvent, CloudLiveTool, CloudMedia, CloudMessage, CloudMessageBlock } from "@hx-aioa/protocol";
import { TXT_CA_WORKING } from "./constants";

// 对话页的纯逻辑: 本地消息合并, 回复是否落定, 事件流的 message 先并进列表, 正在工作的临时气泡
export type Streaming = { messageId: string; text: string; tools?: CloudLiveTool[]; media?: CloudMedia[] };
// 等的是最新发出的那条; 运行中又发了 (插话), 旧的记进 replaced 不再单独等, 免得 Hark 把插话并进同一条回复时旧的挂到超时
export type Waiting = { messageId: string; since: number; replaced: string[] };
export type Failed = { text: string };
// 点了停止: 云端不支持远端停止时如实说; 之后会话状态里的 "在工作" 不再挂气泡, 直到再发或又有逐字
export type Stopped = { unsupported: boolean };
// 事件流 busy / typing 给的这个账号的忙闲 (比 20 秒一次的会话列表新), 列表重取后以列表为准
export type Acct = { busy: boolean; text?: string };
export const WORKING_ID = "working";
const RUNNING = /^(running|pending|active|started|working|queued)$/i;

/** 服务端列表 + 还没被服务端确认的本地消息 (自己刚发的), 按时间排。 */
export function mergeLocal(server: CloudMessage[], local: CloudMessage[]): CloudMessage[] {
  const texts = new Set(server.filter((m) => m.role === "user").map((m) => m.text.trim()));
  const keep = local.filter((m) => !texts.has(m.text.trim()));
  return [...server, ...keep].sort((a, b) => a.createdAt - b.createdAt);
}

/** 逐字收尾后重取的列表里有没有这条回复: 只看最后一条自己发的之后的回复, id 相同 (上游逐字 id 带 hark_ 前缀, 列表里可能不带) 或正文相同 */
export function landed(list: CloudMessage[], live: Streaming): boolean {
  const bare = bareMessageId(live.messageId);
  const text = live.text.trim();
  const turn = list.slice(list.map((m) => m.role).lastIndexOf("user") + 1);
  return turn.some((m) => m.role === "assistant" && (m.id === live.messageId || m.id === bare || (text !== "" && m.text.trim() === text)));
}

/** 发出的那条之后有没有已经落定的回复 */
export function settled(list: CloudMessage[], messageId: string): boolean {
  const at = list.findIndex((m) => m.id === messageId);
  const next = at >= 0 ? list[at + 1] : undefined;
  return Boolean(next && next.role === "assistant" && !next.blocks.some((b) => (b.type === "tool" && b.status === "running") || (b.type === "status" && RUNNING.test(b.state))));
}

const toolBlocks = (tools?: CloudLiveTool[]): CloudMessageBlock[] =>
  (tools ?? []).map((t) => ({ type: "tool", name: t.name, status: t.status, ...(t.summary ? { summary: t.summary } : {}) }));

/** 事件流里落定的一条消息 (带正文时) 先并进列表, 随后再节流重取以服务端为准。 */
// 自己发的那条由本地气泡顶着, 不按事件插: BotArk 的回显 id 是回复的 id, 会和随后的回复撞成一条
export function upsertEvent(list: CloudMessage[], e: Extract<CloudAgentStreamEvent, { type: "message" }>): CloudMessage[] {
  if (!e.messageId || e.text === undefined || e.role === "user") return list;
  const blocks: CloudMessageBlock[] = [...(e.text ? [{ type: "markdown" as const, text: e.text }] : []), ...toolBlocks(e.tools)];
  const m: CloudMessage = { id: e.messageId, role: e.role ?? "assistant", text: e.text, blocks, createdAt: e.createdAt ?? Date.now(), ...(e.media ? { media: e.media } : {}) };
  const at = list.findIndex((x) => x.id === m.id);
  if (at >= 0 && list[at]!.role !== m.role) return list;
  return at >= 0 ? list.map((x, i) => (i === at ? { ...x, ...m } : x)) : [...list, m];
}

/** 正在工作中: 把实时动态 (思考 / 搜索等), 逐字的正文, 工具过程与附件拼成一个临时气泡 */
export function workingBubble(liveText: string | undefined, live: Streaming | null): CloudMessage {
  const blocks: CloudMessageBlock[] = [{ type: "status", state: "working", text: liveText || TXT_CA_WORKING }, ...toolBlocks(live?.tools)];
  if (live?.text) blocks.push({ type: "markdown", text: live.text });
  return { id: live?.messageId ?? WORKING_ID, role: "assistant", text: live?.text ?? "", blocks, createdAt: Date.now(), ...(live?.media ? { media: live.media } : {}) };
}

/** 逐字落定后列表里还没有这条: 先当成一条消息留着 (时间排在已有的之后), 等列表有了再换成正式的 */
export function withLive(list: CloudMessage[], live: Streaming): CloudMessage[] {
  if (!live.text.trim() || landed(list, live)) return list;
  const at = Math.max(0, ...list.map((m) => m.createdAt)) + 1;
  return [...list, { id: live.messageId, role: "assistant", text: live.text, blocks: [{ type: "markdown", text: live.text }, ...toolBlocks(live.tools)], createdAt: at, ...(live.media ? { media: live.media } : {}) }];
}

