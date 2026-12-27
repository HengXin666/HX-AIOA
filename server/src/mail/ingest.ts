import {
  MAIL_CHANNEL,
  MAIL_SOURCE_PREFIX,
  MAIL_TITLE,
  MAX_TITLE_LENGTH,
  categoryOf,
  digestMail,
  vendorOf,
  type Envelope,
  type EventData,
  type FileRef,
  type EventInput,
  type IngestResult,
  type MailBodyKind,
  type MailInfo,
  type MailBatchReply,
  type MailHoldItem,
  type MailInput,
  type MailInReply,
  type MailReach,
  type MailVia,
  type SourceInfo,
  type SourceRef,
} from "@hx-aioa/protocol";
import { htmlToText, writeEvent } from "../api-events";
import { aop } from "../aop/run";
import type { Core, Principal } from "../core";
import { storageOf } from "../files/storage";
import { claimFiles } from "../files/store";
import { EventStore } from "../store";
import { syncChat } from "../chat-sync";
import { inMailScope } from "./scope";

// 列表摘要与 HTML 卡片的上限, 与普通消息一致
const MAX_SUMMARY = 500;
const MAX_HTML = 64 * 1024;
const NO_SUBJECT = "(无主题)";
const MAIL_ICON = "mail";
const OWNER: Principal = { owner: true };
const BY = "mail";
const HTML_FILE = { name: "原文.html", mime: "text/html; charset=utf-8" };
const TEXT_FILE = { name: "正文.txt", mime: "text/plain; charset=utf-8" };

const clean = (addr: string) => addr.trim().toLowerCase();

/** 一封信 -> 邮件群里的一条事件; 同一个 Message-ID 再来只覆盖不重复。经切点 ingest.mail, 索引与规则转发在切面里。 */
export async function mailIn(core: Core, input: MailInput, via: MailVia, who: Principal = OWNER): Promise<IngestResult> {
  const key = input.messageId?.trim();
  const source = sourceOf(vendorOf(clean(input.from)));
  const dedupe = key ? EventStore.dedupeOf({ source, dedupeKey: key }) : null;
  // 邮件群归部署主人: 切点主体总是主人, 子号或 key 推来的信也进主人的索引
  const by = core.users.ownerId();
  // 入库提示 (feed 守卫) 不在切点契约里, 另外带出来
  const seen: { warnings?: IngestResult["warnings"] } = {};
  // 正文文件建行时预记引用, 入库认领 (#1884): 每封带正文文件的信少写一次 refs + 1
  const r = await claimFiles(core.files, () => aop.run(core, "ingest.mail", { input, via, dedupe, by, owner: !!who.owner }, (x) => writeMail(core, x.input, x.via, x.dedupe, who, seen)));
  return { id: r.id, delivered: r.delivered, ...(r.channel ? { channel: r.channel } : {}), ...(r.id && seen.warnings ? { warnings: seen.warnings } : {}) };
}

// 按投递 key 去重 (#2021): 走批与回落直进带同一个 key, 进过 (或正在进) 的直接回原结果
const KEY_KEEP_MS = 10 * 60_000;
const KEY_MAX = 512;
const keyed = new WeakMap<Core, Map<string, { at: number; p: Promise<IngestResult> }>>();

/** 同一个 key 10 分钟内只进一次; 进失败的忘掉 (下次重进)。没有 key 照常进。 */
export function mailInOnce(core: Core, input: MailInput, via: MailVia, key?: string, now = Date.now()): Promise<IngestResult> {
  if (!key) return mailIn(core, input, via);
  let m = keyed.get(core);
  if (!m) keyed.set(core, (m = new Map()));
  const hit = m.get(key);
  if (hit && now - hit.at < KEY_KEEP_MS) return hit.p;
  const p = mailIn(core, input, via);
  const seen = m;
  seen.set(key, { at: now, p });
  p.catch(() => (seen.get(key)?.p === p ? seen.delete(key) : undefined));
  while (seen.size > KEY_MAX) seen.delete(seen.keys().next().value as string);
  return p;
}

/**
 * 一批收信 (#2021, hxoad 合批后由领头 Worker 一次交来): 按批内顺序逐封串行走 mailInOnce, 切点与存储都不变;
 * 第一封时整批的旧信与转发记录一次取齐, 预览帧只发最后一帧。停在出错的那封, ids 只含已进的前几封。
 */
export async function mailBatchIn(core: Core, items: MailHoldItem[], via: MailVia): Promise<MailBatchReply> {
  const dedupes = items.flatMap((x) => {
    const k = typeof x.input.messageId === "string" ? x.input.messageId.trim() : "";
    const d = k && typeof x.input.from === "string" ? EventStore.dedupeOf({ source: sourceOf(vendorOf(clean(x.input.from))), dedupeKey: k }) : null;
    return d ? [d] : [];
  });
  const ids: string[] = [];
  return inMailScope(core, dedupes, async () => {
    try {
      for (const x of items) ids.push((await mailInOnce(core, x.input, via, x.key)).id);
      return { ids };
    } catch (e) {
      return { ids, err: e instanceof Error ? e.message : String(e) };
    }
  });
}

/** Hub RPC mailIn (Worker email 入口的原路): 按 key 去重进一封, ask 时顺带回直连地址 (#2021)。 */
export async function mailInRpc(core: Core, input: MailInput, opt: { key?: string; ask?: boolean }): Promise<MailInReply> {
  const id = (await mailInOnce(core, input, "cf", opt.key)).id;
  const reach = opt.ask ? await mailReach(core) : undefined;
  return reach ? { id, reach } : { id };
}

/** 主人 hxoad 的直连地址 (切点 store.vps.reach, 同交接包直连 #2001): Worker 收信经它合批; 没有给 undefined。 */
export async function mailReach(core: Core): Promise<MailReach | undefined> {
  const r = await aop.run(core, "store.vps.reach", { uid: core.users.ownerId() ?? "" }, async () => ({}) as { base?: string; token?: string }).catch(() => ({}) as { base?: string; token?: string });
  return r.base && r.token ? { base: r.base, token: r.token } : undefined;
}

export const sourceOf = (vendor: string): SourceRef => ({ id: MAIL_SOURCE_PREFIX + vendor, name: vendor, type: "email", icon: MAIL_ICON });

/** 一封信解析成的邮件记录内容 (#1594): 内核写 ev 与邮件插件存后端共用, 正文已按需存 R2。 */
export type MailDraft = { source: SourceRef; data: EventData; priority: Envelope["priority"]; otp: boolean; ts?: number; key?: string };

export async function draftMail(core: Core, input: MailInput, via: MailVia, prev: Envelope | null): Promise<MailDraft> {
  const from = clean(input.from);
  const to = clean(input.to);
  const vendor = vendorOf(from);
  const subject = (input.subject ?? "").trim().slice(0, MAX_TITLE_LENGTH) || NO_SUBJECT;
  const text = input.text?.trim() || (input.html ? htmlToText(input.html) : "");
  // 精简正文与验证码等随事件一次写入 (#146), 不另写表
  const d = digestMail({ subject, from, name: input.name, html: input.html, text: input.text, ts: input.ts ?? Date.now(), code: input.code });
  const code = d.otp?.code;
  const category = categoryOf(from);
  const mail: MailInfo = { from, to, vendor, category, via, kind: d.kind };
  if (input.name) mail.name = input.name.trim();
  if (input.rcpt && clean(input.rcpt) !== to) mail.rcpt = clean(input.rcpt);
  if (input.list) mail.list = clean(input.list);
  if (d.otp) {
    mail.otp = d.otp;
    mail.code = d.otp.code;
  }
  if (d.brief) mail.brief = d.brief;
  if (d.links.length) mail.links = d.links;
  if (d.facts.length) mail.facts = d.facts;
  if (input.spoof) mail.spoof = true;
  const data: EventData = { title: subject, severity: input.spoof ? "warning" : code ? "normal" : "info", mail };
  const summary = (d.body || text).slice(0, MAX_SUMMARY);
  if (summary) data.summary = summary;
  await keepBody(core, data, input.html, text, prev);
  // 冒充的信不响铃, 即使带验证码
  const priority = code && !input.spoof ? "need_me" : "worth_reading";
  const out: MailDraft = { source: sourceOf(vendor), data, priority, otp: !!d.otp };
  if (input.ts !== undefined) out.ts = input.ts;
  const key = input.messageId?.trim();
  if (key) out.key = key;
  return out;
}

/** 同一封信原样重投 (#1400): 主人收的, 不带验证码, 不是冒充, 内容, 级别与时间都没变。 */
export const sameMail = (prev: Envelope | null, d: MailDraft, input: MailInput, who: Principal): prev is Envelope =>
  prev?.kind === "event" && !prev.deleted && !!who.owner && !d.otp && !input.spoof && input.ts !== undefined && prev.ts === input.ts && prev.priority === d.priority && JSON.stringify(prev.data) === JSON.stringify(d.data);

// 切点 ingest.mail 的 core:
async function writeMail(core: Core, input: MailInput, via: MailVia, dedupe: string | null, who: Principal, seen: { warnings?: IngestResult["warnings"] }): Promise<{ id: string; delivered: number; channel?: string; fresh: boolean; same?: boolean }> {
  // 已有的信重投只覆盖, 不再触发规则
  const prev = dedupe ? await core.store.byDedupe(dedupe) : null;
  const fresh = !prev;
  const d = await draftMail(core, input, via, prev);
  if (sameMail(prev, d, input, who)) return { id: prev.id, delivered: prev.route?.action === "drop" ? 0 : 1, ...(prev.channel ? { channel: prev.channel } : {}), fresh, same: true };
  const ev: EventInput = { kind: "event", channel: MAIL_CHANNEL, priority: d.priority, data: d.data };
  if (d.ts !== undefined) ev.ts = d.ts;
  if (d.key) ev.dedupeKey = d.key;
  // 来源按厂商分: 群里头像 / 名字显示厂商, 同一家的信能被规则一起处理
  const origin: { source: SourceRef; sourceInfo: SourceInfo | null } = { source: d.source, sourceInfo: null };
  const r = await writeEvent(core, who, ev, origin);
  if (r.warnings) seen.warnings = r.warnings;
  ensureMailChat(core);
  return { id: r.id, delivered: r.delivered, ...(r.channel ? { channel: r.channel } : {}), fresh };
}

/**
 * 完整正文: HTML 原文或超过摘要的长文本存 R2 (data.file, 删信时随引用计数删掉), 库里只留摘要。
 * 同一封信重投时沿用已存的文件。没绑 R2 时小 HTML 内联, 长文本只留摘要。
 */
async function keepBody(core: Core, data: EventData, html: string | undefined, text: string, prev: Envelope | null): Promise<void> {
  const kind: MailBodyKind | undefined = html ? "html" : text.length > MAX_SUMMARY ? "text" : undefined;
  if (!kind || !data.mail) return;
  const old = prev?.kind === "event" && prev.data.mail?.body === kind ? prev.data.file : undefined;
  const spec = kind === "html" ? HTML_FILE : TEXT_FILE;
  const file: FileRef | null = old ?? (await core.files.save(MAIL_CHANNEL, spec.name, html ?? text, spec.mime, BY, storageOf(await core.config.settings())));
  if (file) data.file = file;
  else if (html && html.length <= MAX_HTML) data.html = html;
  else return;
  data.mail.body = kind;
}

// 第一封信到达时建好邮件群 (邮件插件存后端时也调): 标题 "邮件", 用邮件视图
export function ensureMailChat(core: Core): void {
  const cur = core.chats.chat(MAIL_CHANNEL);
  if (cur?.view === "mail") return;
  const now = Date.now();
  core.chats.replaceChat({ ...(cur ?? { channel: MAIL_CHANNEL }), title: cur?.title ?? MAIL_TITLE, view: "mail", updated: now });
  if (!cur) core.chats.onNewGroup?.(MAIL_CHANNEL);
  syncChat(core, MAIL_CHANNEL);
}
