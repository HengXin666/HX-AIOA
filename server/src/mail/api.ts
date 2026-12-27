import {
  MAIL_PAGE_DEFAULT,
  MAIL_PAGE_MAX,
  MAIL_SEARCH_MAX,
  MAX_MAIL_TEXT,
  PATH_MAIL,
  PATH_MAIL_BODY,
  PATH_MAIL_FACETS,
  PATH_MAIL_HX_EMAIL,
  PATH_MAIL_ICON,
  PATH_MAIL_ITEM,
  QUERY_ACCOUNT,
  QUERY_BEFORE,
  QUERY_CATEGORY,
  QUERY_LIMIT,
  QUERY_MAIL_SEARCH,
  QUERY_VENDOR,
  parseMailInput,
  type Envelope,
  type MailBody,
  type MailInput,
  type MailList,
  MAIL_PLUGIN,
} from "@hx-aioa/protocol";
import { CODE_NOT_FOUND, DELETE, GET, POST } from "../constants";
import { isDoc } from "./docs";
import { OWNER, type ReqCtx, route } from "../core";
import { badJson, clampInt, fail, json, readJson } from "../http";
import { mailIn } from "./ingest";
import { mailIcon } from "./icon";
import type { PluginRoute } from "../plugins/sdk/types";
import type { MailService } from "./service";

const WRITE = "events:write";
const HX_EMAIL_EVENT = "new_mail";
const HX_EMAIL_TEST = "test";
const ERR_NO_BODY = "这封信没有完整正文";
const ERR_NO_MAIL = "邮件不存在";
const escapeHtml = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const textPage = (t: string) => `<pre style="white-space:pre-wrap;word-break:break-word;font:inherit">${escapeHtml(t)}</pre>`;

/** 列表只要摘要: 去掉内联 HTML, 正文另取 (GET /mail/{id}/body)。 */
export function slim(ev: Envelope): Envelope {
  if (ev.kind !== "event" || ev.data.html === undefined) return ev;
  const { html: _h, ...data } = ev.data;
  return { ...ev, data };
}

// 显式标类型: 经登记表推断会成环
export const mailSvc = (c: { core: ReqCtx["core"] }): MailService => (c.core.l2a as { get: (id: string) => unknown }).get(MAIL_PLUGIN) as MailService;

/** 按 id 取信: 新信在插件后端, 旧信在 ev; 没有插件服务 (单测只挂了路由) 时只看 ev。 */
export async function mailsOf(c: ReqCtx, ids: string[]): Promise<Envelope[]> {
  const svc = (c.core.l2a as { get?: (id: string) => unknown }).get?.(MAIL_PLUGIN) as MailService | undefined;
  return svc ? svc.envelopes(c.core, ids) : (await Promise.all(ids.map(async (id) => (await c.core.store.get(id)) ?? []))).flat().filter((ev) => !ev.deleted);
}

export async function list(c: ReqCtx): Promise<Response> {
  const q = c.url.searchParams;
  const limit = clampInt(q.get(QUERY_LIMIT), MAIL_PAGE_DEFAULT, MAIL_PAGE_MAX);
  // 索引在 D1; 新信 (ml_) 从插件后端取, 改前的旧信回 Hub 的 ev, 已删的取不到直接丢 (#1594)
  const ids = await mailSvc(c).list({
    limit,
    vendor: q.get(QUERY_VENDOR) || undefined,
    // 空串 = 未知收件人, 也是一个可筛的账号
    account: q.has(QUERY_ACCOUNT) ? (q.get(QUERY_ACCOUNT) ?? "") : undefined,
    category: q.get(QUERY_CATEGORY) || undefined,
    before: clampInt(q.get(QUERY_BEFORE), 0, Number.MAX_SAFE_INTEGER) || undefined,
    q: q.get(QUERY_MAIL_SEARCH)?.trim().slice(0, MAIL_SEARCH_MAX) || undefined,
  });
  const messages = (await mailsOf(c, ids.slice(0, limit))).map(slim);
  return json({ messages, more: ids.length > limit } satisfies MailList);
}

/** 完整正文: 内联 HTML, 或 R2 里的原文 / 长文本 (文本转成可显示的 HTML)。 */
export async function body(c: ReqCtx): Promise<Response> {
  const [ev] = await mailsOf(c, [decodeURIComponent(c.params[0] ?? "")]);
  if (!ev || ev.kind !== "event" || !ev.data.mail) return fail(404, ERR_NO_BODY, CODE_NOT_FOUND);
  const { html, file, mail } = ev.data;
  const raw = html ?? (file ? await c.core.files.text(file.id) : null);
  if (raw === null) return fail(404, ERR_NO_BODY, CODE_NOT_FOUND);
  return json({ html: mail.body === "text" ? textPage(raw) : raw } satisfies MailBody);
}

/** 删一封存在插件后端的信 (#1594); 旧信仍走按 seq 撤回。 */
export async function remove(c: ReqCtx): Promise<Response> {
  const id = decodeURIComponent(c.params[0] ?? "");
  const svc = mailSvc(c);
  const [doc] = isDoc(id) ? await svc.envelopes(c.core, [id]) : [];
  if (!doc) return fail(404, ERR_NO_MAIL, CODE_NOT_FOUND);
  await svc.drop(c.core, doc);
  return json({ ok: true });
}

async function push(c: ReqCtx): Promise<Response> {
  const body = await readJson(c.req);
  if (body === undefined) return badJson();
  const p = parseMailInput(body);
  if (!p.ok) return fail(400, p.error);
  return json(await mailIn(c.core, p.value, "api", c.who));
}

// HX-Email Webhook 原样接收: { event, message_id, usable_email, message: { from, to, subject, body, received_at, verification_code } }
async function hxEmail(c: ReqCtx): Promise<Response> {
  const body = (await readJson(c.req)) as Record<string, unknown> | undefined;
  if (!body || typeof body !== "object") return badJson();
  if (body.event === HX_EMAIL_TEST) return json({ ok: true });
  if (body.event !== HX_EMAIL_EVENT) return fail(400, "只接收 new_mail 事件");
  const m = (body.message ?? {}) as Record<string, unknown>;
  const usable = (body.usable_email ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const input: MailInput = { from: str(m.from), to: str(usable.address) || str(m.to) };
  const subject = str(m.subject);
  const text = str(m.body).slice(0, MAX_MAIL_TEXT);
  if (subject) input.subject = subject;
  if (text) input.text = text;
  if (str(m.verification_code)) input.code = str(m.verification_code);
  if (body.message_id !== undefined) input.messageId = `hx-email:${String(body.message_id)}`;
  const p = parseMailInput(input);
  if (!p.ok) return fail(400, p.error);
  return json(await mailIn(c.core, p.value, "hx-email", c.who));
}

// 收信入口与图标不看插件启用 (gate none): 停用了插件推来的信也照收, 只是不进索引
export const MAIL_ROUTES: PluginRoute[] = [
  route(GET, PATH_MAIL, OWNER, list),
  route(GET, PATH_MAIL_FACETS, OWNER, async (c) => json(await mailSvc(c).facets())),
  route(GET, PATH_MAIL_BODY, OWNER, body),
  route(DELETE, PATH_MAIL_ITEM, OWNER, remove),
  { ...route(GET, PATH_MAIL_ICON, OWNER, (c) => (mailSvc(c), mailIcon(decodeURIComponent(c.params[0] ?? "")))), gate: "none" },
  { ...route(POST, PATH_MAIL, WRITE, push), gate: "none" },
  { ...route(POST, PATH_MAIL_HX_EMAIL, WRITE, hxEmail), gate: "none" },
];
