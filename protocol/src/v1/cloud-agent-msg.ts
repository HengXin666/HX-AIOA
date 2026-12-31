import { parseCloudMedia, type CloudMedia, type CloudMessage, type CloudMessageBlock } from "./plugin-cloud-agent";
import type { CloudMediaAt } from "./plugin-cloud-agent-media";
import { cloudAsks, toolMore } from "./cloud-agent-tool";

// 网关 (BotArk) 原始消息归一成两端同用的 CloudMessage (#187); 服务端代理与客户端直连 (#1737) 同一套

type Obj = Record<string, unknown>;

const obj = (v: unknown): Obj => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
// 工具摘要可能是整段输出, 只留开头, 免得每次取消息都搬大段文本
const SUMMARY_MAX = 200;
export const CLOUD_RUNNING_STATE = /^(running|pending|active|started|working|queued|waiting_for_input|awaiting_input)$/i;
const RUNNING = CLOUD_RUNNING_STATE;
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
  return { type: "tool", name, status, ...(summary ? { summary } : {}), ...toolMore(t) };
}

// 正文里的 Markdown 图片 ![名字](地址): 地址是 http(s) 或上游内部引用 (scheme://) 时当附件
const MD_IMAGE = /!\[([^\]\n]*)\]\(<?((?:https?:\/\/|[a-z][a-z0-9+.-]*:\/\/)[^\s)>]+)>?(?:\s+"[^"]*")?\)/gi;

/** 正文里的 Markdown 图片抽成附件 (Agent 不走 media 而是贴图片链接时也能成群图片), 正文里删掉, 别的原样。 */
function mdImages(text: string): { text: string; media: Obj[] } {
  const media: Obj[] = [];
  const rest = text.replace(MD_IMAGE, (_all, alt: string, url: string) => (media.push({ kind: "image", url, ...(alt.trim() ? { name: alt.trim() } : {}) }), ""));
  return media.length ? { text: rest.replace(/\n{3,}/g, "\n\n").trim(), media } : { text, media };
}

const ABS_URL = /^https?:\/\//i;
const SIGNED = /[?&](x-amz-signature|signature)=/i;
const HAS_EXT = /\.[a-z0-9]{1,5}$/i;
/** 上游 media 里其实是网页链接的一项: 别处的 http(s) 地址, 文件类, 没给类型, 不是签名直链, 路径末段没有扩展名。 */
export function isPageLink(m: CloudMedia): m is CloudMedia & { url: string } {
  if (m.kind !== "file" || m.mime || !m.url || !ABS_URL.test(m.url) || SIGNED.test(m.url)) return false;
  try {
    return !HAS_EXT.test(new URL(m.url).pathname);
  } catch {
    return false;
  }
}

/** 一条远端消息 -> 通用块; 文本保持 markdown, 工具调用 / 状态 / 错误各成一块; where 给了附件的相对引用改写成 Hub 代理地址。 */
export function normalizeMessage(raw: unknown, where?: CloudMediaAt): CloudMessage {
  const m = obj(raw);
  const pics = mdImages(str(m.text) || str(m.content));
  const text = pics.text;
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
  const listed = Array.isArray(m.media) ? m.media : Array.isArray(m.artifacts) ? m.artifacts : [];
  const parsed = parseCloudMedia([...listed, ...pics.media], at) ?? [];
  // 网页链接 (GitHub PR, 提交) 上游也放进 media: 当正文链接, 不当附件去取 (取回 html 只会 "没取到")
  const links = parsed.filter(isPageLink).map((x) => `[${x.name || x.url}](${x.url})`);
  if (links.length) blocks.splice(text ? 1 : 0, 0, { type: "markdown", text: links.join("\n") });
  const files = parsed.filter((x) => !isPageLink(x));
  const media = files.length ? files : undefined;
  const html = renderHtml(blocks);
  const asks = cloudAsks(m.asks);
  return {
    id: str(m.id),
    role: str(m.role).toLowerCase() === "user" ? "user" : "assistant",
    text: text || links.join("\n") || blocks.filter((b) => b.type === "error").map((b) => (b as { text: string }).text).join("\n") || mediaText(media),
    blocks,
    createdAt: num(m.createdAt),
    ...(html ? { html } : {}),
    ...(media ? { media } : {}),
    ...(asks.length ? { asks } : {}),
  };
}

/** 按接入归一一批消息 (附件走这条接入的代理)。 */
export const normalizerOf = (gateway: string, base: string, accountId?: string) => (raw: unknown) => normalizeMessage(raw, { gateway, base, ...(accountId ? { accountId } : {}) });

/** 只有附件时的摘要 (通知与群里用): "[图片] a.png [文件] b.pdf"。 */
export function mediaText(media?: CloudMedia[]): string {
  return (media ?? []).map((x) => `[${x.kind === "image" ? "图片" : "文件"}] ${x.name ?? ""}`.trim()).join(" ");
}

/** 发回群的正文: 原文或出错说明; 只有附件时 text 是附件占位, 这里为空 (附件另成文件消息)。 */
export const saidText = (m: CloudMessage): string => (m.blocks.some((b) => b.type === "markdown" || b.type === "error") ? m.text.trim() : "");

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
 * 发出那条之后这一回合的回复 (#880): messageId 认来源前缀 (发送接口回 hark_<id>, 列表里是 <id>, 同 listId); 本身是回复就从它起。
 * 紧跟着的同文用户消息 (同一条被重发了几次, 网关并成一回合回) 跳过, 别的用户消息之后的不算; 收到下一条用户消息为止的全部 Agent 消息, 按时间。
 */
export function replyTurn(list: CloudMessage[], messageId: string): CloudMessage[] {
  const sorted = [...list].sort((a, b) => a.createdAt - b.createdAt);
  const id = listId(sorted, messageId);
  let at = id ? sorted.findIndex((m) => m.id === id) : -1;
  if (at < 0) return [];
  const sent = sorted[at]!;
  if (sent.role === "user") while (sorted[at + 1]?.role === "user" && sorted[at + 1]!.text.trim() === sent.text.trim()) at++;
  else at--;
  const out: CloudMessage[] = [];
  for (let i = at + 1; i < sorted.length && sorted[i]!.role === "assistant"; i++) out.push(sorted[i]!);
  return out;
}

/** 一条消息的回复: 这一回合的第一条 Agent 消息 (见 replyTurn)。 */
export const matchReply = (list: CloudMessage[], messageId: string): CloudMessage | undefined => replyTurn(list, messageId)[0];

// 网关回调里的 id 可能比消息接口多一段来源前缀 (Hark 回调 hark_<id>, 列表里是 <id>, #685)
const ID_PREFIX = /^[a-z][a-z0-9]*_/i;
/** 回调给的 id 在会话里对应的那条消息 id: 原样有就用原样, 否则去掉来源前缀再找; 都没有为空。 */
export function listId(list: CloudMessage[] | null, id: string): string {
  if (!id || !list) return "";
  if (list.some((m) => m.id === id)) return id;
  const bare = id.replace(ID_PREFIX, "");
  return bare !== id && list.some((m) => m.id === bare) ? bare : "";
}

/** 去掉来源前缀的 id (发送记录按它再找一次); 没有前缀原样。 */
export const bareId = (id: string): string => id.replace(ID_PREFIX, "");

// 回合卡 看对话 定位 (#2120 一): 卡在第一段回复转回群时才开 (face.at), 这一回合送进网关的那句在它之前; 取 at 之前 (宽 TURN_FOCUS_SLACK_MS) 最后一条用户消息
export const TURN_FOCUS_SLACK_MS = 5_000;
export const TURN_FOCUS_PAGES = 10;
export type TurnFocus = { kind: "row"; id: string } | { kind: "older" } | { kind: "none" };
/** 已加载的行里找这一回合的起点: 更早的页只会更早, 所以命中就是它; 没命中还能往前翻要 older, 翻到头 (或还没落库) 给 none, 停在底部 */
export function turnFocus(rows: readonly { id: string; ts: number; mine: boolean }[], at: number, more: boolean): TurnFocus {
  const hit = rows.filter((r) => r.mine && r.ts <= at + TURN_FOCUS_SLACK_MS).pop();
  if (hit) return { kind: "row", id: hit.id };
  return more ? { kind: "older" } : { kind: "none" };
}
