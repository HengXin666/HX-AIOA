import { parseCloudMedia, type CloudMedia, type CloudMediaAt, type CloudMessage, type CloudMessageBlock, type CloudRun, MAX_CARD_BYTES, type MsgCard, type MsgCardPart, type MsgCardSeg, type MsgCardState, type TurnRecordItem } from "@hx-aioa/protocol";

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
  return {
    id: str(m.id),
    role: str(m.role).toLowerCase() === "user" ? "user" : "assistant",
    text: text || links.join("\n") || blocks.filter((b) => b.type === "error").map((b) => (b as { text: string }).text).join("\n") || mediaText(media),
    blocks,
    createdAt: num(m.createdAt),
    ...(html ? { html } : {}),
    ...(media ? { media } : {}),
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

// 上游此刻在做什么 (#712) 的几种写法; 网关 Agent 动态 (activity) 优先, 取不到时从游标之后还在生成的那条消息推
const LIVE_TOOL = "正在执行";
const LIVE_WRITE = "正在写回复";
/** 游标 cur 之后还在生成的那条 (到下一条用户消息为止): 有进行中的工具写 "正在执行 X", 有进行中的状态写它的说明, 只是正文还在写写 "正在写回复"; 没有为空。 */
export function liveOf(list: CloudMessage[], cur: string): string {
  const sorted = [...list].sort((a, b) => a.createdAt - b.createdAt);
  const at = sorted.findIndex((m) => m.id === cur);
  for (const m of sorted.slice(at + 1)) {
    if (m.role === "user") return "";
    if (!stillRunning(m)) continue;
    const tool = m.blocks.find((b) => b.type === "tool" && b.status === "running");
    if (tool?.type === "tool") return `${LIVE_TOOL} ${tool.name}`;
    const st = m.blocks.find((b) => b.type === "status" && RUNNING.test(b.state));
    if (st?.type === "status") return st.text ?? st.state;
    return LIVE_WRITE;
  }
  return "";
}

/** 执行记录 (#712): 网关会话按时间排成记录条目; mid (转发的那条, 认来源前缀) 起到下一条用户消息前的是这一回合 (mine); 图片与文件原样带上, 只有附件时正文不写占位。 */
export function recordItems(list: CloudMessage[], mid: string): TurnRecordItem[] {
  const sorted = [...list].sort((a, b) => a.createdAt - b.createdAt);
  const id = listId(sorted, mid);
  let inTurn = false;
  return sorted.map((m) => {
    if (m.role === "user") inTurn = !!id && m.id === id;
    const steps = m.blocks.flatMap((b) => (b.type === "tool" ? [{ name: b.name, status: b.status, ...(b.summary ? { summary: b.summary } : {}) }] : []));
    const live = stillRunning(m) ? liveOf([m], "") || LIVE_WRITE : "";
    return { id: m.id, role: m.role, text: m.media ? saidText(m) : m.text, at: m.createdAt, ...(steps.length ? { steps } : {}), ...(m.media ? { media: m.media } : {}), ...(live ? { live } : {}), ...(inTurn ? { mine: true } : {}) };
  });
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

/** 还标着进行中, 但这批消息里已有完整回复的运行 (限定账号 / 会话时只看对得上的)。 */
export function repliedRuns(runs: CloudRun[], list: CloudMessage[], accountId?: string, projectId?: string): { messageId: string; replyId?: string }[] {
  const mine = (want: string | undefined, have: string | undefined) => !want || !have || want === have;
  return runs.flatMap((r) => {
    if (r.status !== "running" || !mine(accountId, r.accountId) || !mine(projectId, r.projectId)) return [];
    const reply = matchReply(list, r.messageId);
    return reply && !stillRunning(reply) ? [{ messageId: r.messageId, ...(reply.id ? { replyId: reply.id } : {}) }] : [];
  });
}

// 切点 hengxin666.cloud-agent.run.collect 的 core: 实现 (#685)
/** 一轮: 发出那条前面最近的用户消息之后, 下一条用户消息之前的全部 Agent 消息 (按时间); 发出那条不在这页里时用回调给的回复 id 找, 都找不到为空。 */
export function collectRun(list: CloudMessage[], sentId: string, replyId?: string): CloudMessage[] {
  const sorted = [...list].sort((a, b) => a.createdAt - b.createdAt);
  let at = sorted.findIndex((m) => m.id === sentId);
  if (at < 0 && replyId) at = sorted.findIndex((m) => m.id === replyId);
  if (at < 0) return [];
  let from = at;
  while (from >= 0 && sorted[from]!.role === "assistant") from--;
  const out: CloudMessage[] = [];
  for (let i = from + 1; i < sorted.length && sorted[i]!.role === "assistant"; i++) out.push(sorted[i]!);
  return out;
}

/** 这一轮回完了没有: 有消息, 且没有进行中的工具或状态。 */
export const runSettled = (run: CloudMessage[]): boolean => run.length > 0 && !run.some(stillRunning);

// ask: 发出的那条全文 (卡片里 "我" 那一段), 没给用 quote
export type RunNoticeInput = { messages: CloudMessage[]; state: MsgCardState; who: string; quote: string; ask?: string; head?: string; error?: string; fallback?: string };
const ASK_SEG = "ask";
const ME = "我";
const SUMMARY_TEXT = 300;
// 卡的标题 (#1835): 一个会话一张卡, 标题只写它现在的状态, 回的是哪句在卡里我那段与卡尾小字里; 词同回合卡 TURN_STATE_LABEL 与卡尾 TAIL_*
const HEAD: Record<MsgCardState, string> = { going: "工作中", done: "已回复", error: "回复出错" };

function push(parts: MsgCardPart[], part: MsgCardPart): void {
  const last = parts[parts.length - 1];
  if (last?.type === "steps" && part.type === "steps") last.steps.push(...part.steps);
  else if (last?.type === "media" && part.type === "media") last.media.push(...part.media);
  else parts.push(part);
}

/** 桥接回合卡的部件 (#687): 按网关消息顺序, 每条先正文 (Markdown 块), 再相邻工具调用并成一组, 出错一行, 最后它的附件; 附件先是占位 (id 是来源地址, wait), 存成群文件后由 turnApply 换掉。 */
export function turnParts(list: CloudMessage[]): MsgCardPart[] {
  const parts: MsgCardPart[] = [];
  for (const m of list) {
    for (const b of m.blocks) {
      if (b.type === "markdown") parts.push({ type: "markdown", text: b.text });
      else if (b.type === "tool") push(parts, { type: "steps", steps: [{ name: b.name, status: b.status, ...(b.summary ? { summary: b.summary } : {}) }] });
      else if (b.type === "error") parts.push({ type: "note", tone: "danger", text: b.text });
    }
    const media = (m.media ?? []).map((x) => ({ kind: x.kind, ...(x.name ? { name: x.name } : {}), ...(x.mime ? { mime: x.mime } : {}), ...(x.size === undefined ? {} : { size: x.size }), id: mediaKey(x), wait: true }));
    if (media.length) push(parts, { type: "media", media });
  }
  return parts;
}

/** 附件在来源里的键: 地址, 没地址时 种类:名字 (回合卡占位与盯梢存文件按它对上)。 */
export const mediaKey = (m: CloudMedia): string => m.url || `${m.kind}:${m.name ?? ""}`;

// 切点 hengxin666.cloud-agent.run.render 的 core: 实现 (#685)
/** 一轮画成一张卡片: 正文按顺序, 相邻的工具调用并成一组操作, 附件成图片 / 文件组, 出错一行; text 是系统通知用的摘要。 */
export function runNotice(input: RunNoticeInput): { text: string; card: MsgCard } {
  const parts: MsgCardPart[] = [];
  const segs: MsgCardSeg[] = [{ id: ASK_SEG, role: "user", who: { name: ME }, parts: [{ type: "markdown", text: input.ask || input.quote }] }];
  for (const m of input.messages) {
    const own: MsgCardPart[] = [];
    const both = (p: MsgCardPart) => (push(parts, p), push(own, structuredClone(p)));
    for (const b of m.blocks) {
      if (b.type === "markdown") both({ type: "markdown", text: b.text });
      else if (b.type === "tool") both({ type: "steps", steps: [{ name: b.name, status: b.status, ...(b.summary ? { summary: b.summary } : {}) }] });
      else if (b.type === "error") both({ type: "note", tone: "danger", text: b.text });
    }
    if (m.media?.length) both({ type: "media", media: m.media.map((x) => ({ ...x })) });
    if (own.length) segs.push({ id: m.id || `m${segs.length}`, role: "assistant", who: { name: input.who }, ...(m.createdAt ? { at: m.createdAt } : {}), parts: own });
  }
  const extra: MsgCardPart[] = [];
  if (!parts.length && input.fallback) extra.push({ type: "markdown", text: input.fallback });
  if (input.error) extra.push({ type: "note", tone: "danger", text: input.error });
  if (extra.length) {
    parts.push(...extra);
    const last = segs[segs.length - 1]!;
    if (last.role === "assistant" && !input.fallback) last.parts.push(...structuredClone(extra));
    else segs.push({ id: input.error ? "error" : "fallback", role: "assistant", who: { name: input.who }, parts: structuredClone(extra) });
  }
  const body = parts.flatMap((p) => (p.type === "markdown" || p.type === "note" ? [p.text] : [])).join("\n").slice(0, SUMMARY_TEXT);
  const media = mediaText(parts.flatMap((p) => (p.type === "media" ? p.media : [])));
  const steps = parts.reduce((n, p) => n + (p.type === "steps" ? p.steps.length : 0), 0);
  const tail = [media, steps ? `${steps} 步操作` : ""].filter(Boolean).join(" · ");
  const head = `云 Agent 「${input.who}」${input.head ?? HEAD[input.state]}`;
  const text = [body || tail ? `${head}:` : head, body, tail].filter(Boolean).join("\n");
  // 段与平铺的 parts 各一份 (旧客户端只认 parts); 合起来超过上限时只留段
  const card: MsgCard = { state: input.state, parts, segs };
  return { text, card: JSON.stringify(card).length > MAX_CARD_BYTES ? { ...card, parts: [] } : card };
}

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

/** 盯梢的起始游标 (#685): 要是会话里真有的 id (前缀按 listId 去掉); 对不上时从发出的那条续, 否则盯梢第一轮就因 "对不上" 停掉, 后续回复全丢。 */
export const watchCursor = (list: CloudMessage[] | null, hookId: string, sentId: string): string => listId(list, hookId) || sentId;
