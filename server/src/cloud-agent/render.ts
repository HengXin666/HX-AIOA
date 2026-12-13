import { parseCloudMedia, type CloudMedia, type CloudMediaAt, type CloudMessage, type CloudMessageBlock, type CloudRun } from "@hx-aioa/protocol";

type Obj = Record<string, unknown>;

const obj = (v: unknown): Obj => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
// 工具摘要可能是整段输出, 只留开头, 免得每次取消息都搬大段文本
const SUMMARY_MAX = 200;
const RUNNING = /^(running|pending|active|started|working|queued|waiting_for_input|awaiting_input)$/i;
const DONE_STATE = /^(completed?|done|succeeded|success|finished|ok)$/i;
const STATE_ZH: Record<string, string> = {
  running: "进行中", pending: "排队中", queued: "排队中", active: "进行中", started: "进行中", working: "进行中",
  waiting_for_input: "等待输入", awaiting_input: "等待输入", failed: "失败", error: "出错", errored: "出错",
  cancelled: "已取消", canceled: "已取消", stopped: "已停止", interrupted: "被中断", timeout: "超时", timed_out: "超时",
};

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function toolStatus(value: string): "running" | "done" | "error" {
  if (RUNNING.test(value)) return "running";
  if (/^(failed|errored|error)$/i.test(value)) return "error";
  return "done";
}

function toolBlock(raw: unknown): CloudMessageBlock | null {
  const t = obj(raw);
  const name = str(t.name) || str(t.title) || "tool";
  const status = toolStatus(str(t.status));
  const summary = (str(t.summary) || str(t.url) || str(t.command) || str(t.result)).slice(0, SUMMARY_MAX);
  return { type: "tool", name, status, ...(summary ? { summary } : {}) };
}

/** 一条远端消息 -> 通用块; 文本保持 markdown, 工具调用 / 状态 / 错误各成一块; where 给了附件的相对引用改写成 Hub 代理地址。 */
export function normalizeMessage(raw: unknown, where?: CloudMediaAt): CloudMessage {
  const m = obj(raw);
  const text = str(m.text) || str(m.content);
  const blocks: CloudMessageBlock[] = [];
  if (text) blocks.push({ type: "markdown", text });
  if (Array.isArray(m.toolCalls)) {
    for (const item of m.toolCalls) {
      const block = toolBlock(item);
      if (block) blocks.push(block);
    }
  }
  // 正常完成的状态不成块 (否则气泡里多一行 completed); 其余给中文说明, 认不出的原样
  const jobStatus = str(m.jobStatus);
  if (jobStatus && !DONE_STATE.test(jobStatus)) blocks.push({ type: "status", state: jobStatus, ...(STATE_ZH[jobStatus.toLowerCase()] ? { text: STATE_ZH[jobStatus.toLowerCase()] } : {}) });
  const error = str(m.error);
  if (error) blocks.push({ type: "error", text: error });
  // 只有附件的消息不塞空文本块; 上游给了 media / artifacts 就带上 (取不到就没有)
  const at = where && !where.accountId && str(m.accountId) ? { ...where, accountId: str(m.accountId) } : where;
  const media = parseCloudMedia(m.media, at) ?? parseCloudMedia(m.artifacts, at);
  const html = renderHtml(blocks);
  return {
    id: str(m.id),
    role: str(m.role).toLowerCase() === "user" ? "user" : "assistant",
    text: text || blocks.filter((b) => b.type === "error").map((b) => (b as { text: string }).text).join("\n") || mediaText(media),
    blocks,
    createdAt: num(m.createdAt),
    ...(html ? { html } : {}),
    ...(media ? { media } : {}),
  };
}

/** 按接入归一一批消息 (附件走这条接入的代理)。 */
export const normalizerOf = (gateway: string, base: string, accountId?: string) => (raw: unknown) => normalizeMessage(raw, { gateway, base, ...(accountId ? { accountId } : {}) });

/** 只有附件时的摘要 (通知与群里用): "[图片] a.png [文件] b.pdf"。 */
function mediaText(media?: CloudMedia[]): string {
  return (media ?? []).map((x) => `[${x.kind === "image" ? "图片" : "文件"}] ${x.name ?? ""}`.trim()).join(" ");
}

/** 把非文本块拼成一张沙箱可渲染的卡片; 只有文本时返回空, 由客户端按 markdown 渲染。 */
export function renderHtml(blocks: CloudMessageBlock[]): string {
  const extra = blocks.filter((b) => b.type !== "markdown") as Exclude<CloudMessageBlock, { type: "markdown" }>[];
  if (!extra.length) return "";
  const rows = extra.map((b) => {
    if (b.type === "tool") {
      const color = b.status === "error" ? "#b42318" : b.status === "running" ? "#b54708" : "#067647";
      return `<div style="display:flex;gap:8px;align-items:flex-start;padding:6px 0;border-top:1px solid #e5e7eb"><code style="color:${color};font-size:12px">${escapeHtml(b.name)}</code><span style="color:#374151;font-size:12px">${escapeHtml(b.summary ?? "")}</span></div>`;
    }
    if (b.type === "status") {
      return `<div style="padding:6px 0;color:#6b7280;font-size:12px">${escapeHtml(b.text ?? b.state)}</div>`;
    }
    return `<div style="padding:6px 0;color:#b42318;font-size:12px">${escapeHtml(b.text)}</div>`;
  }).join("");
  return `<div style="font-family:system-ui,sans-serif;padding:10px 12px;border-radius:10px;background:#f9fafb">${rows}</div>`;
}

/** 回复是否还在生成: 有进行中的工具, 或状态块是进行中的状态。 */
export function stillRunning(m: CloudMessage): boolean {
  return m.blocks.some((b) => (b.type === "tool" && b.status === "running") || (b.type === "status" && RUNNING.test(b.state)));
}

/**
 * 桥接一回合的全部回复 (#674): 从最早还没回的那次转发 from 起, 到这次回调 replyTo 之后的下一条用户消息为止 (到 last 为止, 给了就含它),
 * 中间插话的用户消息跳过, 回复按时间顺序全收, 不只取一条。from 不在这批消息里时从 replyTo 起; 都不在返回空。
 */
export function turnReplies(list: CloudMessage[], from: string, replyTo: string, last?: string): CloudMessage[] {
  const sorted = [...list].sort((a, b) => a.createdAt - b.createdAt);
  const to = sorted.findIndex((m) => m.id === replyTo);
  const start = sorted.findIndex((m) => m.id === from);
  const at = start >= 0 && (to < 0 || start <= to) ? start : to;
  if (at < 0) return [];
  const out: CloudMessage[] = [];
  for (let i = at + 1; i < sorted.length; i++) {
    const m = sorted[i]!;
    if (m.role === "user") {
      if (i > to) break;
      continue;
    }
    if (m.text.trim()) out.push(m);
    if (last && m.id === last) break;
  }
  return out;
}

/**
 * 盯梢 (#681): 游标 cur (上次发回群的那条) 之后写完的回复, 按时间顺序, 到下一条用户消息为止 (user 为真) 或停在还在生成的那条前 (下次再取);
 * cur 不在这批消息里时 lost 为真 (对不上就不发, 免得重复)。
 */
export function repliesAfter(list: CloudMessage[], cur: string): { replies: CloudMessage[]; user: boolean; lost: boolean } {
  const sorted = [...list].sort((a, b) => a.createdAt - b.createdAt);
  const at = sorted.findIndex((m) => m.id === cur);
  if (at < 0) return { replies: [], user: false, lost: true };
  const replies: CloudMessage[] = [];
  for (const m of sorted.slice(at + 1)) {
    if (m.role === "user") return { replies, user: true, lost: false };
    if (stillRunning(m)) break;
    if (m.text.trim()) replies.push(m);
  }
  return { replies, user: false, lost: false };
}

/** 一条消息的回复: messageId 本身是回复就用它; 是发出的消息就取它之后, 下一条用户消息之前的第一条回复。 */
export function matchReply(list: CloudMessage[], messageId: string): CloudMessage | undefined {
  const sorted = [...list].sort((a, b) => a.createdAt - b.createdAt);
  const at = sorted.findIndex((m) => m.id === messageId);
  if (at < 0) return undefined;
  if (sorted[at]!.role === "assistant") return sorted[at];
  const next = sorted[at + 1];
  return next?.role === "assistant" ? next : undefined;
}

/** 还标着进行中, 但这批消息里已有完整回复的运行 (限定账号 / 会话时只看对得上的)。 */
export function repliedRuns(runs: CloudRun[], list: CloudMessage[], accountId?: string, projectId?: string): { messageId: string; replyId?: string }[] {
  const mine = (want: string | undefined, have: string | undefined) => !want || !have || want === have;
  return runs.flatMap((r) => {
    if (r.status !== "running" || !mine(accountId, r.accountId) || !mine(projectId, r.projectId)) return [];
    const reply = matchReply(list, r.messageId);
    return reply && !stillRunning(reply) ? [{ messageId: r.messageId, ...(reply.id ? { replyId: reply.id } : {}) }] : [];
  });
}
