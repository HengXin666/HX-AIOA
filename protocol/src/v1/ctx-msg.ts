import { SOURCE_TYPE_USER, USER_SOURCE_PREFIX } from "../index";
import { messageText, type Envelope } from "./event";
import { ctxMention, type CtxAttach, type CtxMsg, type CtxMsgKind } from "./ctx";

const KB = 1024;
const IMAGE_MIME = "image/";

export const ctxSize = (n: number): string =>
  n < KB ? `${n}B` : n < KB * KB ? `${Math.round(n / KB)}KB` : `${(n / KB / KB).toFixed(1)}MB`;

const stripUser = (id: string): string => (id.startsWith(USER_SOURCE_PREFIX) ? id.slice(USER_SOURCE_PREFIX.length) : id);

function bodyText(ev: Envelope): string {
  return messageText(ev.kind, ev.data as { title?: string; summary?: string });
}

export type CtxNormOpts = { roomName?: string; nameOf?: (src: string) => string | undefined };

/** Envelope 归一成对外消息; 指标没有对外形状, 返回 null。撤回 / 删除留 gone, 渲染时略去。 */
export function ctxFromEnvelope(ev: Envelope, opts: CtxNormOpts = {}): CtxMsg | null {
  if (ev.kind === "metric") return null;
  const nameOf = (src: string) => opts.nameOf?.(src) ?? src;
  const msg: CtxMsg = {
    seq: ev.seq,
    ts: ev.ts,
    room: ev.channel ?? "",
    from: ev.by ?? stripUser(ev.source.id),
    name: ev.source.name || ev.source.id,
    kind: "text",
    text: bodyText(ev),
  };
  if (opts.roomName) msg.roomName = opts.roomName;
  if (ev.source.type !== SOURCE_TYPE_USER) msg.bot = true;
  if (ev.deleted) msg.gone = true;
  if (ev.mentions?.length) msg.mentions = [...ev.mentions];
  if (ev.reply) msg.quote = { seq: ev.reply.seq, from: stripUser(ev.reply.src), name: nameOf(ev.reply.src), text: ev.reply.text };
  if (ev.kind !== "event") return { ...msg, kind: "card", attach: { type: "卡片", summary: msg.text.split("\n")[0] ?? "", handle: `card:${ev.seq}` }, text: "" };
  const d = ev.data;
  let kind: CtxMsgKind = "text";
  let attach: CtxAttach | undefined;
  if (d.bundle) {
    kind = "bundle";
    msg.bundle = { count: d.bundle.count, room: d.bundle.from, head: d.bundle.head.map((h) => ({ from: stripUser(h.src), name: nameOf(h.src), text: h.text })) };
    msg.text = "";
  } else if (d.file) {
    kind = d.file.mime.startsWith(IMAGE_MIME) ? "image" : "file";
    attach = { type: kind === "image" ? "图片" : "文件", summary: `${d.file.name} ${ctxSize(d.file.size)}`, handle: `file:${d.file.id}` };
    msg.text = d.summary ?? "";
  } else if (d.mail) {
    kind = "mail";
    attach = { type: "邮件", summary: `${d.mail.name ?? d.mail.from}: ${d.title}`, handle: `mail:${ev.seq}` };
    msg.text = "";
  } else if (d.feed) {
    kind = "feed";
    attach = { type: "推送", summary: `${d.feed.source ?? d.title} ${d.feed.items.length} 条`, handle: `feed:${ev.seq}` };
    msg.text = "";
  } else if (d.html) {
    kind = "card";
    attach = { type: "卡片", summary: d.title, handle: `card:${ev.seq}` };
    msg.text = "";
  }
  return { ...msg, kind, ...(attach ? { attach } : {}) };
}

type Mentionable = { mentions?: string[]; from?: string; source?: { id: string } };

/** 是否触发这把外接令牌: 结构化 @ 了 ctx:<id> 且不是它自己发的; @全体 不算。 */
export function ctxTriggered(msg: Mentionable, grantId: string): boolean {
  const me = ctxMention(grantId);
  if (!msg.mentions?.includes(me)) return false;
  const sender = msg.source?.id ?? msg.from;
  return sender !== me && sender !== grantId;
}

/** 补充 (#778): 没 @ 它, 但引用的那条 @ 了它或就是它发的; 自己发的不算。ref 是被引用的那条。 */
export function ctxSupplement(msg: Mentionable, ref: Mentionable | undefined, grantId: string): boolean {
  if (!ref || msg.mentions?.includes(ctxMention(grantId))) return false;
  const me = ctxMention(grantId);
  const sender = msg.source?.id ?? msg.from;
  if (sender === me || sender === grantId) return false;
  return !!ref.mentions?.includes(me) || (ref.source?.id ?? ref.from) === me;
}
