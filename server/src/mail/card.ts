import { MAIL_CARD_SOURCE, MAIL_CHANNEL, MAIL_TITLE, type Envelope, type EventData, type EventInput, type MailCardInfo, type RouteInfo, type SourceRef } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { mailScope } from "./scope";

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

/** 卡这一版的内容: 标题带封数与最新一封的主题 (推送就用它), 验证码放最前; lines 是更早的几行。 */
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
    card: { state: "done", parts: [{ type: "markdown", text: [...lines].slice(0, RECENT_LINES).join("\n") }] },
  };
}

/** 现在这张卡, 以及下一封信要不要新起一张 (还没有卡, 或主人读过它)。 */
export async function cardNow(core: Core): Promise<{ prev: MailEv | null; fresh: boolean }> {
  const prev = await core.store.byDedupe(`${MAIL_CARD_SOURCE}|${CARD_KEY}`);
  const ok = prev?.kind === "event" && !prev.deleted ? prev : null;
  const read = core.chats.reads.get(core.users.ownerId() ?? "", MAIL_CHANNEL);
  return { prev: ok, fresh: !ok || read >= ok.seq };
}

// 这几封 (旧到新) 加到卡上之后的内容
function nextData(prev: MailEv | null, fresh: boolean, docs: MailEv[]): EventData {
  const newest = docs[docs.length - 1]!;
  const n = (fresh ? 0 : (prev?.data.mailCard?.n ?? 0)) + docs.length;
  return cardData(newest, n, [...docs].reverse().map(lineOf).concat(fresh ? [] : linesOf(prev)));
}

/** 几封新信 (旧到新) 落到卡上: 要新起就插一张, 否则封数加上原地改; 推送按算好的路由走。 */
export async function bumpCard(core: Core, docs: MailEv[], route: RouteInfo): Promise<Envelope> {
  // 落库这一版已含批里攒着的那几封, 之前留着的预览帧作废 (#2021)
  const s = mailScope(core);
  if (s) s.frame = undefined;
  const { prev, fresh } = await cardNow(core);
  const input: EventInput = { kind: "event", channel: MAIL_CHANNEL, priority: docs[docs.length - 1]!.priority, dedupeKey: CARD_KEY, data: nextData(prev, fresh, docs) };
  return core.pipeline.fromInput(input, { source: CARD_SOURCE, sourceInfo: null }, route, { fill: !fresh });
}

/** 窗口内攒着的信只给在线端发一帧改好的卡 (同 seq, 不写库), 邮件页照旧刷新; 落库等窗口到点。一批收信里只发最后一帧 (#2021)。 */
export function previewCard(core: Core, prev: MailEv, docs: MailEv[]): void {
  const send = () => core.sockets.deliverEv({ ...prev, data: nextData(prev, false, docs) });
  const s = mailScope(core);
  if (s) s.frame = send;
  else send();
}
