import {
  MAIL_CHANNEL,
  MAIL_PREFS_DEFAULT,
  PATH_MAIL_FORWARD,
  PATH_MAIL_PREFS,
  PATH_MAIL_RULES,
  SOURCE_TYPE_USER,
  USER_SOURCE_PREFIX,
  MAIL_EDGE_KEY,
  knownSenderDomains,
  mailTargetKey,
  parseMailPrefs,
  parseMailRules,
  rulesHit,
  type Envelope,
  type MailEdge,
  type MailForwarded,
  parseForward,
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
import { ApiFail, fail, json, readJson } from "../http";
import { removeMessage } from "../recall";
import { ownerSeesRoom } from "../perm";
import { hintRoute } from "../rules/engine";
import type { PluginRoute } from "../plugins/sdk/types";
import { mailSvc, mailsOf } from "./api";
import { destsOf } from "./dests";
import { isDoc } from "./docs";
import { sendMailOut } from "./send";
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
  "mail.forward": { in: { ev: Envelope; target: MailTarget; by?: string }; out: { ok: boolean; id?: string } };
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

/** 手动转到邮箱: send_email 发纯文本 (不带附件)。 */
async function mailOut(core: Core, ev: Envelope, email: string): Promise<{ ok: boolean }> {
  if (ev.kind !== "event" || !ev.data.mail) throw new ApiFail(404, CODE_NOT_FOUND, ERR_NO_MAIL);
  const svc = mailSvc({ core });
  await svc.init();
  await sendMailOut(core.env, ev, email, (await plainOf(core, ev)).trim(), destsOf(svc));
  return { ok: true };
}

/** 切点 mail.forward: core: 转进群用 forwardMail, 转邮箱用 send_email (规则命中的邮箱目标已在 Worker 收信时转出, 不经这里)。 */
export const forwardTo = (core: Core, x: MailPoints["mail.forward"]["in"]) =>
  aop.run(core, "mail.forward", x, async (y) => ("chat" in y.target ? { ok: true, id: (await forwardMail(core, y.ev, y.target.chat, y.by)).id } : mailOut(core, y.ev, y.target.email)));

/** 新信到达后按规则自动转; 冒充的信不转。同一个目标只转一次, 有一条要求不保留就删掉。返回是否命中。 */
export async function applyRules(core: Core, svc: MailService, ev: Envelope): Promise<boolean> {
  if (ev.kind !== "event" || !ev.data.mail || ev.data.mail.spoof) return false;
  await svc.init();
  const { hits } = await matchRules(core, { mail: ev.data.mail, subject: ev.data.title, rules: mailRules(svc) });
  const done = new Set<string>();
  // 转邮箱的已在 Worker 收信时用 forward() 原样转出 (mail/edge.ts), 这里只转群
  for (const r of hits) {
    if ("email" in r.target) continue;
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
  const target = parseForward(await readJson(c.req));
  if (typeof target === "string") return fail(400, target);
  const [ev] = await mailsOf(c, [decodeURIComponent(c.params[0] ?? "")]);
  if (!ev) return fail(404, ERR_NO_MAIL, CODE_NOT_FOUND);
  const out = await forwardTo(c.core, { ev, target, ...(c.who.owner && c.who.user ? { by: c.who.user.id } : {}) });
  if (!out.ok || ("chat" in target && !out.id)) return fail(409, "转发没有完成");
  return json(("chat" in target ? { id: out.id ?? "", channel: target.chat } : { email: target.email }) satisfies MailForwarded);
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
