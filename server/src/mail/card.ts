import { MAIL_CARD_SOURCE, MAIL_CHANNEL, MAIL_TITLE, type Envelope, type EventData, type EventInput, type MailCardInfo, type RouteInfo, type SourceRef } from "@hx-aioa/protocol";
import type { Core } from "../core";

// 邮件群的聚合卡 (#1594): 信存插件后端, 群里只有这一张卡; 主人读过它之后来的第一封才换新 seq (插 1 次), 其余原地改
const CARD_KEY = "inbox";
const CARD_SOURCE: SourceRef = { id: MAIL_CARD_SOURCE, name: MAIL_TITLE, type: "email", icon: "mail" };
const RECENT_LINES = 5;

type MailEv = Envelope & { kind: "event" };

const lineOf = (doc: MailEv) => `- ${doc.data.mail?.vendor ?? ""} · ${doc.data.title}`;
const linesOf = (prev: Envelope | null): string[] => {
  const md = prev?.kind === "event" ? prev.data.card?.parts.find((p) => p.type === "markdown") : undefined;
  return md && md.type === "markdown" ? md.text.split("\n").filter(Boolean) : [];
};

/** 卡这一版的内容: 标题带封数与最新一封的主题 (推送就用它), 验证码放最前。 */
export function cardData(doc: MailEv, n: number, lines: string[]): EventData {
  const m = doc.data.mail;
  const info: MailCardInfo = { n, latest: doc.id, from: m?.from ?? "", vendor: m?.vendor ?? "" };
  if (m?.otp) info.otp = m.otp;
  const code = m?.otp?.code ?? m?.code;
  const head = `新邮件 ${n} 封: ${doc.data.title}`;
  return {
    title: code && !m?.spoof ? `验证码 ${code} · ${head}` : head,
    summary: `${m?.vendor ?? ""}: ${doc.data.title}`,
    severity: doc.data.severity,
    mailCard: info,
    card: { state: "done", parts: [{ type: "markdown", text: [lineOf(doc), ...lines].slice(0, RECENT_LINES).join("\n") }] },
  };
}

/** 一封新信到了: 主人读过上一张卡 (或还没有卡) 就新起一张, 否则封数加一原地改; 推送按这封信算好的路由走。 */
export async function bumpCard(core: Core, doc: MailEv, route: RouteInfo): Promise<Envelope> {
  const prev = core.store.byDedupe(`${MAIL_CARD_SOURCE}|${CARD_KEY}`);
  const read = core.chats.reads.get(core.users.ownerId() ?? "", MAIL_CHANNEL);
  const fresh = !prev || prev.kind !== "event" || !!prev.deleted || read >= prev.seq;
  const n = fresh ? 1 : (prev.data.mailCard?.n ?? 0) + 1;
  const input: EventInput = { kind: "event", channel: MAIL_CHANNEL, priority: doc.priority, dedupeKey: CARD_KEY, data: cardData(doc, n, fresh ? [] : linesOf(prev)) };
  return core.pipeline.fromInput(input, { source: CARD_SOURCE, sourceInfo: null }, route, { fill: !fresh });
}
