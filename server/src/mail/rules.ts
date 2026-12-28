import {
  MAIL_CHANNEL,
  MAIL_PREFS_DEFAULT,
  MAX_ID_LENGTH,
  PATH_MAIL_FORWARD,
  PATH_MAIL_PREFS,
  PATH_MAIL_RULES,
  SOURCE_TYPE_USER,
  USER_SOURCE_PREFIX,
  MAIL_EDGE_KEY,
  MAIL_FWD_HEADER,
  domainOf,
  isMailAddr,
  knownSenderDomains,
  mailTargetKey,
  parseMailPrefs,
  parseMailRules,
  rulesHit,
  type Envelope,
  type MailDest,
  type MailEdge,
  type MailForwarded,
  type MailInfo,
  type MailPrefs,
  type MailPrefsView,
  type MailRule,
  type MailRules,
  type MailTarget,
  type RouteInfo,
} from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import { htmlToText, messageInput } from "../api-events";
import { CODE_NOT_FOUND, GET, OWNER_NAME, POST, PUT } from "../constants";
import { type Core, OWNER, type ReqCtx, route } from "../core";
import type { Env } from "../env";
import { ApiFail, badJson, fail, json, readJson } from "../http";
import { removeMessage } from "../recall";
import { ownerSeesRoom } from "../perm";
import { hintRoute } from "../rules/engine";
import type { PluginRoute } from "../plugins/sdk/types";
import { mailSvc, mailsOf } from "./api";
import { isDoc } from "./docs";
import { KEY_DESTS } from "./dests";
import type { MailService } from "./service";

const KEY_PREFS = "prefs";
const KEY_RULES = "rules";
// 转发正文上限: 够 Agent 读懂, 不把整封资讯塞进群
const MAX_FWD_TEXT = 3500;
const TZ_MS = 8 * 3600_000;
const ROUTE_FWD: RouteInfo = hintRoute("quiet", "邮件转发");
const ERR_NO_MAIL = "邮件不存在";
const ERR_NO_CHAT = "目标群不存在";

// 邮件的切点 (#2284, 契约在协议 aop-points-core.ts): 业务代码只经 matchRules / forwardTo 调
export type MailPoints = {
  "mail.rule.match": { in: { mail: MailInfo; subject: string; rules: MailRule[] }; out: { hits: MailRule[] } };
  "mail.forward": { in: { ev: Envelope; target: MailTarget; by?: string; manual?: boolean }; out: { ok: boolean; id?: string; error?: string } };
};

// 设置在插件服务里 (D1 加内存缓存), 读前先 init
export const mailPrefs = (svc: MailService): MailPrefs => svc.getConf<MailPrefs>(KEY_PREFS, MAIL_PREFS_DEFAULT);
// 存的可能是旧形状 (只有 channel), 读时按协议解析
function mailRules(svc: MailService): MailRule[] {
  const r = parseMailRules({ rules: svc.getConf<unknown[]>(KEY_RULES, []) });
  return typeof r === "string" ? (console.warn("邮件规则读不出:", r), []) : r;
}
const timeOf = (ts: number) => new Date(ts + TZ_MS).toISOString().slice(0, 16).replace("T", " ");

async function plainOf(core: Core, ev: Envelope): Promise<string> {
  if (ev.kind !== "event") return "";
  const { html, file, mail, summary } = ev.data;
  const raw = html ?? (file ? await core.files.text(file.id) : null);
  if (raw === null) return summary ?? "";
  return mail?.body === "html" ? htmlToText(raw) : raw;
}

/**
 * 把一封信以主人的名义转进群: 标题, 发件人, 收件, 时间, 纯文本正文 (截断), 原文作附件。
 * 来源是主人 (user:), 所以群里监听的 Agent 会被叫醒; 路由安静, 信本身已经提醒过。
 */
export async function forwardMail(core: Core, ev: Envelope, channel: string, by?: string): Promise<Envelope> {
  if (ev.kind !== "event" || !ev.data.mail) throw new ApiFail(404, CODE_NOT_FOUND, ERR_NO_MAIL);
  // 转发与自动规则都以母号身份发, 母号看不到的群 (#487) 当不存在
  if (!core.chats.chat(channel) || !ownerSeesRoom(core, channel)) throw new ApiFail(404, CODE_NOT_FOUND, ERR_NO_CHAT);
  const m = ev.data.mail;
  const body = (await plainOf(core, ev)).trim();
  const cut = body.length > MAX_FWD_TEXT ? `${body.slice(0, MAX_FWD_TEXT)}\n...(已截断, 原文见附件)` : body;
  const head = [`转发邮件: ${ev.data.title}`, `发件人: ${m.name ? `${m.name} <${m.from}>` : m.from}`, m.to ? `收件: ${m.to}` : "", `时间: ${timeOf(ev.ts)}`].filter(Boolean);
  const input = messageInput({ text: `${head.join("\n")}\n\n${cut}` });
  if (typeof input === "string") throw new ApiFail(400, "BAD_REQUEST", input);
  input.channel = channel;
  input.fwd = { src: m.vendor, ts: ev.ts, channel: MAIL_CHANNEL };
  if (ev.data.file && input.kind === "event") input.data = { ...input.data, file: ev.data.file };
  const uid = by ?? core.users.ownerId();
  const user = uid ? core.users.get(uid) : undefined;
  const source = { id: USER_SOURCE_PREFIX + (uid ?? "owner"), name: user?.display || user?.name || OWNER_NAME, type: SOURCE_TYPE_USER };
  return core.pipeline.fromInput(input, { source, ...(uid ? { by: uid } : {}) }, ROUTE_FWD);
}

/** 切点 mail.rule.match: core: 协议 rulesHit。 */
export const matchRules = (core: Core, x: MailPoints["mail.rule.match"]["in"]) => aop.run(core, "mail.rule.match", x, async (y) => ({ hits: rulesHit(y.rules, y.mail, y.subject) }));

// 手动转到邮箱 (#2284): Hub 经 CF send_email 绑定 MAIL_OUT 发一封纯文本 (正文, 不含附件), 只发给 CF 账号下已验证的目标地址
// 发件地址取 MAIL_FROM, 没配时用这封信的投递地址 (CF 路由域名上的地址, CF 只许从开了邮件路由的域名发)
export const ERR_NO_MAIL_OUT = "没绑 send_email (MAIL_OUT), 手动转到邮箱不可用";
export const ERR_NO_FROM = "没有发信地址: 配 MAIL_FROM, 或只转经 CF 路由收到的信";
export const ERR_UNVERIFIED = "只能转到在 CF 验证过的邮箱";
export const ERR_OWN_DOMAIN = "不能转回本路由域名 (会成环)";

/** 测试换掉 make; 线上按 CF 文档用 cloudflare:email 的 EmailMessage。 */
export const mailOut = {
  make: async (from: string, to: string, raw: string): Promise<EmailMessage> => {
    const { EmailMessage: Msg } = await import("cloudflare:email");
    return new Msg(from, to, raw);
  },
};

export type Outgoing = { to: string; subject: string; text: string; rcpt?: string; refs?: string };

const b64 = (s: string) => {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
};
const word = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);
const wrap = (s: string) => s.replace(/.{1,76}/g, "$&\r\n");

/** 拼一封 UTF-8 纯文本 MIME; 带防环头, 再收到时 Worker 不按规则转。 */
export function mimeOf(from: string, x: Outgoing, now = Date.now()): string {
  const id = `<aioa-fwd-${now.toString(36)}-${Math.random().toString(36).slice(2, 10)}@${domainOf(from)}>`;
  const head = [
    `From: ${from}`,
    `To: ${x.to}`,
    `Subject: ${word(x.subject)}`,
    `Date: ${new Date(now).toUTCString()}`,
    `Message-ID: ${id}`,
    ...(x.refs ? [`References: ${x.refs}`] : []),
    `${MAIL_FWD_HEADER}: 1`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: base64",
  ];
  return `${head.join("\r\n")}\r\n\r\n${wrap(b64(x.text))}`;
}

/** 返回出错原因, 成功回 null。dests 是 CF 目标地址缓存: 有缓存时只放行其中已验证的; 没缓存 (没配 CF_MAIL_TOKEN) 交给 CF 判。 */
export async function sendOut(env: Pick<Env, "MAIL_OUT" | "MAIL_FROM">, dests: MailDest[], x: Outgoing): Promise<string | null> {
  if (!env.MAIL_OUT) return ERR_NO_MAIL_OUT;
  const from = (env.MAIL_FROM || x.rcpt || "").trim().toLowerCase();
  if (!from) return ERR_NO_FROM;
  const to = x.to.trim().toLowerCase();
  if (domainOf(to) === domainOf(from)) return ERR_OWN_DOMAIN;
  if (dests.length && !dests.some((d) => d.email === to && d.verified)) return ERR_UNVERIFIED;
  try {
    await env.MAIL_OUT.send(await mailOut.make(from, to, mimeOf(from, { ...x, to })));
    return null;
  } catch (e) {
    console.warn("手动转到邮箱失败:", to, String(e));
    return `CF 发信出错: ${String(e)}`;
  }
}

/** 手动转到邮箱: 标题, 发件人, 时间, 纯文本正文 (不含附件), 经 send_email 发给已验证的地址。 */
async function mailToBox(core: Core, ev: Envelope, to: string): Promise<{ ok: boolean; id?: string; error?: string }> {
  if (ev.kind !== "event" || !ev.data.mail) throw new ApiFail(404, CODE_NOT_FOUND, ERR_NO_MAIL);
  const m = ev.data.mail;
  const head = [`---------- 转发的邮件 ----------`, `发件人: ${m.name ? `${m.name} <${m.from}>` : m.from}`, m.to ? `收件: ${m.to}` : "", `时间: ${timeOf(ev.ts)}`, `主题: ${ev.data.title}`, "(附件未随转发, 原信在 HX-AIOA 邮件页)"].filter(Boolean);
  const svc = mailSvc({ core });
  await svc.init();
  const error = await sendOut(core.env, svc.getConf<MailDest[]>(KEY_DESTS, []), { to, subject: `Fwd: ${ev.data.title}`, text: `${head.join("\n")}\n\n${(await plainOf(core, ev)).trim()}`, rcpt: m.via === "cf" ? (m.rcpt ?? m.to) : undefined });
  return error ? { ok: false, error } : { ok: true, id: "" };
}

/** 切点 mail.forward: core: 转进群用 forwardMail; 转邮箱: 手动的经 send_email 发正文, 规则命中的在 Worker 收信时已做 (mail/edge.ts), 回 ok 为假。 */
export const forwardTo = (core: Core, x: MailPoints["mail.forward"]["in"]) =>
  aop.run(core, "mail.forward", x, async (y) => ("chat" in y.target ? { ok: true, id: (await forwardMail(core, y.ev, y.target.chat, y.by)).id } : y.manual ? mailToBox(core, y.ev, y.target.email) : { ok: false }));

/** 新信到达后按规则自动转; 冒充的信不转。同一个目标只转一次, 有一条要求不保留就删掉。返回是否命中。 */
export async function applyRules(core: Core, svc: MailService, ev: Envelope): Promise<boolean> {
  if (ev.kind !== "event" || !ev.data.mail || ev.data.mail.spoof) return false;
  await svc.init();
  const { hits } = await matchRules(core, { mail: ev.data.mail, subject: ev.data.title, rules: mailRules(svc) });
  const done = new Set<string>();
  for (const r of hits) {
    const k = mailTargetKey(r.target);
    if (done.has(k)) continue;
    done.add(k);
    await forwardTo(core, { ev, target: r.target }).catch((e) => console.warn("mail rule", r.id, String(e)));
  }
  // 存在插件后端的信 (#1594) 没有 seq, 删后端那封; 旧信按 seq 撤回
  if (hits.some((r) => !r.keep)) await (isDoc(ev.id) ? svc.drop(core, ev) : removeMessage(core, OWNER_PRINCIPAL, ev.seq, "delete")).catch(() => undefined);
  return hits.length > 0;
}
const OWNER_PRINCIPAL = { owner: true } as const;

async function forward(c: ReqCtx): Promise<Response> {
  const body = (await readJson(c.req)) as { channel?: unknown; email?: unknown } | undefined;
  if (!body || typeof body !== "object") return badJson();
  const channel = typeof body.channel === "string" ? body.channel.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (email ? !isMailAddr(email) : !channel || channel.length > MAX_ID_LENGTH) return fail(400, email ? "邮箱地址不合法" : "需要 channel 或 email");
  const [ev] = await mailsOf(c, [decodeURIComponent(c.params[0] ?? "")]);
  if (!ev) return fail(404, ERR_NO_MAIL, CODE_NOT_FOUND);
  const target: MailTarget = email ? { email } : { chat: channel };
  const out = await forwardTo(c.core, { ev, target, manual: true, ...(c.who.owner && c.who.user ? { by: c.who.user.id } : {}) });
  if (!out.ok) return fail(409, out.error ?? "转发没有完成");
  if (email) return json({ id: "", email } satisfies MailForwarded);
  if (!out.id) return fail(409, "转发没有完成");
  return json({ id: out.id, channel } satisfies MailForwarded);
}

async function putPrefs(c: ReqCtx): Promise<Response> {
  const p = parseMailPrefs(await readJson(c.req));
  if (typeof p === "string") return fail(400, p);
  await mailSvc(c).setConf(KEY_PREFS, p);
  return json(p);
}

/** Worker 收信时看的快照 (D1 键 edge): 启用且有转邮箱的规则时写, 否则删; 和上次一样不写。 */
export async function syncEdge(svc: MailService, on = true): Promise<void> {
  await svc.init();
  const rules = mailRules(svc).filter((r) => r.on && ("email" in r.target || r.stop));
  const next: MailEdge | null = on && rules.some((r) => "email" in r.target) ? { rules } : null;
  if (JSON.stringify(svc.getConf<MailEdge | null>(MAIL_EDGE_KEY, null)) === JSON.stringify(next)) return;
  await (next ? svc.setConf(MAIL_EDGE_KEY, next) : svc.delConf(MAIL_EDGE_KEY));
}

async function putRules(c: ReqCtx): Promise<Response> {
  const r = parseMailRules(await readJson(c.req));
  if (typeof r === "string") return fail(400, r);
  const svc = mailSvc(c);
  await svc.setConf(KEY_RULES, r);
  await syncEdge(svc);
  return json({ rules: r } satisfies MailRules);
}

const ready = async (c: ReqCtx) => {
  const svc = mailSvc(c);
  await svc.init();
  return svc;
};

export const MAIL_RULE_ROUTES: PluginRoute[] = [
  route(GET, PATH_MAIL_PREFS, OWNER, async (c) => json({ ...mailPrefs(await ready(c)), known: knownSenderDomains() } satisfies MailPrefsView)),
  route(PUT, PATH_MAIL_PREFS, OWNER, putPrefs),
  route(GET, PATH_MAIL_RULES, OWNER, async (c) => json({ rules: mailRules(await ready(c)) } satisfies MailRules)),
  route(PUT, PATH_MAIL_RULES, OWNER, putRules),
  route(POST, PATH_MAIL_FORWARD, OWNER, forward),
];
