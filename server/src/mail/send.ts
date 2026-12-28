import { MAIL_FWD_HEADER, domainOf, isMailAddr, type Envelope, type MailDest } from "@hx-aioa/protocol";
import type { Env } from "../env";
import { ApiFail } from "../http";

// 详情里手动转到邮箱 (#2284): Worker 的 send_email 绑定发一封纯文本信 (不带附件), CF 只投给账号下已验证的目标地址
const MAX_OUT_TEXT = 100_000;
const B64_LINE = 76;
const TZ_MS = 8 * 3600_000;
export const ERR_NO_SENDER = "没绑 MAIL_OUT (send_email), 转不到邮箱";
export const ERR_NOT_CF = "这封信不是经 CF 邮件路由收的, 没有能发信的本域地址";
export const ERR_OWN_DOMAIN = "不能转回收信的域名";
export const ERR_UNVERIFIED = "这个地址还没在 CF 验证, 先点验证信里的链接";

type MakeMessage = (from: string, to: string, raw: string) => Promise<unknown>;
// cloudflare:email 只在 Worker 里有, 单测换成假的
let make: MakeMessage = async (from, to, raw) => new (await import("cloudflare:email")).EmailMessage(from, to, raw);
export const setMailMaker = (m: MakeMessage): void => void (make = m);

const b64 = (s: string) => {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
};
const wrap = (s: string) => s.replace(new RegExp(`.{1,${B64_LINE}}`, "g"), "$&\r\n");
const word = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);
const timeOf = (ts: number) => new Date(ts + TZ_MS).toISOString().slice(0, 16).replace("T", " ");

/** 发信地址: CF 投给 Worker 的那个地址 (一定在本账号的路由域名上); 别的入口来的信没有。 */
export function senderOf(ev: Envelope): string | null {
  const m = ev.kind === "event" ? ev.data.mail : undefined;
  if (!m || m.via !== "cf") return null;
  const a = (m.rcpt ?? m.to).trim().toLowerCase();
  return isMailAddr(a) ? a : null;
}

/** 拼一封 RFC 5322 纯文本信: 带防环头, 正文先写原信的发件人, 收件与时间。 */
export function rawMail(ev: Envelope, from: string, to: string, text: string, now = Date.now()): string {
  if (ev.kind !== "event" || !ev.data.mail) throw new Error("不是邮件");
  const m = ev.data.mail;
  const head = [`---------- 转发的邮件 ----------`, `发件人: ${m.name ? `${m.name} <${m.from}>` : m.from}`, `收件: ${m.to}`, `时间: ${timeOf(ev.ts)}`, `主题: ${ev.data.title}`, `(附件没有随信转出)`];
  const body = `${head.join("\r\n")}\r\n\r\n${text.slice(0, MAX_OUT_TEXT)}`;
  const lines = [
    `From: ${from}`,
    `To: ${to}`,
    `Subject: ${word(`Fwd: ${ev.data.title}`)}`,
    `Date: ${new Date(now).toUTCString()}`,
    `Message-ID: <${crypto.randomUUID()}@${domainOf(from)}>`,
    `${MAIL_FWD_HEADER}: 1`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: base64",
  ];
  return `${lines.join("\r\n")}\r\n\r\n${wrap(b64(body))}`;
}

const CODE_MAIL_OUT = "MAIL_OUT";
const refuse = (msg: string) => new ApiFail(400, CODE_MAIL_OUT, msg);

/** 手动转到邮箱, 成功回发信地址。发不了的先拦下 (400 带原因), CF 拒收回 502。dests 为缓存的目标地址, 有记录且没验证的不发。 */
export async function sendMailOut(env: Env, ev: Envelope, to: string, text: string, dests: MailDest[]): Promise<string> {
  if (!env.MAIL_OUT) throw refuse(ERR_NO_SENDER);
  const from = senderOf(ev);
  if (!from) throw refuse(ERR_NOT_CF);
  if (domainOf(to) === domainOf(from)) throw refuse(ERR_OWN_DOMAIN);
  if (dests.some((d) => d.email === to && !d.verified)) throw refuse(ERR_UNVERIFIED);
  try {
    await env.MAIL_OUT.send((await make(from, to, rawMail(ev, from, to, text))) as EmailMessage);
  } catch (e) {
    console.warn("邮件转到邮箱失败:", to, String(e));
    throw new ApiFail(502, CODE_MAIL_OUT, `CF 没发出: ${e instanceof Error ? e.message : String(e)}`);
  }
  return from;
}
