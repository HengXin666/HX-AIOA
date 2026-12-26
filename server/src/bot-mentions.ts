import { MAX_TITLE_LENGTH, textMentions, type Envelope, type MentionCandidate, type MsgCard, type MsgCardPart } from "@hx-aioa/protocol";
import { aop } from "./aop/run";
import { isBotSource } from "./bots";
import { roomMentions } from "./chat";
import type { Core } from "./core";

/**
 * 切点 message.mention.text (#1781): 机器人 (外接 hxc_, 定时巡群与交互 Agent hxk_, 桥接回帖) 正文里手写的 "@名字" 认成真 @。
 * core: 名字是本群的人 (含群主) 才算, 记进 mentions, 名字后紧跟正文的补一个空格, 各端才画成 "@名字" 而不是 "@ 一整行"。
 * 只认人: 机器人之间仍只靠显式 --mention 交接 (#330), 免得正文提一句就互相触发。人发的与 HTML 卡片不过这个切点。
 */
export async function botTextMentions(core: Core, ev: Envelope): Promise<Envelope> {
  if (!wantsTextMentions(ev)) return ev;
  const text = (ev.data.summary ?? ev.data.title)!;
  const mentions = ev.mentions ?? [];
  const people = roomPeople(core, ev.channel);
  const out = await aop.run(core, "message.mention.text", { room: ev.channel, source: ev.source, text, mentions, people }, async (x) => {
    const r = textMentions(x.text, x.people);
    return { text: r.text, mentions: [...x.mentions, ...r.ids] };
  });
  // 回合卡与聚合卡两端按 card.parts 画 (MsgCard.tsx, 安卓 GroupRoomParts), 正文段同样补空格, 只认核心名单里的人
  const card = ev.data.card && cardMentions(ev.data.card, people);
  const all = card ? [...out.mentions, ...card.ids] : out.mentions;
  if (out.text === text && all.length === mentions.length && !card?.changed) return ev;
  const data = { ...ev.data, title: out.text.split("\n")[0]!.slice(0, MAX_TITLE_LENGTH) || ev.data.title, ...(card?.changed ? { card: card.card } : {}) };
  if (ev.data.summary !== undefined || out.text !== data.title) data.summary = out.text;
  const ids = roomMentions(all, () => true);
  return { ...ev, data, ...(ids.length ? { mentions: ids } : {}) };
}

function cardMentions(card: MsgCard, people: readonly MentionCandidate[]): { card: MsgCard; ids: string[]; changed: boolean } {
  const ids: string[] = [];
  let changed = false;
  const fix = (parts: MsgCardPart[]): MsgCardPart[] =>
    parts.map((p) => {
      if (p.type !== "markdown") return p;
      const r = textMentions(p.text, people);
      ids.push(...r.ids);
      if (r.text === p.text) return p;
      changed = true;
      return { ...p, text: r.text };
    });
  const next: MsgCard = { ...card, parts: fix(card.parts), ...(card.segs ? { segs: card.segs.map((s) => ({ ...s, parts: fix(s.parts) })) } : {}) };
  return { card: next, ids, changed };
}

/** 同步预判 (入库路径不为每条消息多等一拍): 机器人发的, 不是 HTML 卡片, 正文里有 @ 才过切点。 */
export function wantsTextMentions(ev: Envelope): ev is Envelope & { kind: "event"; channel: string } {
  if (!isBotSource(ev.source) || ev.kind !== "event" || !ev.channel || ev.data.html) return false;
  const text = ev.data.summary ?? ev.data.title;
  return !!text && /[@＠]/.test(text);
}

/** 本群的人: 群主与成员, 显示名与账号名都认。 */
function roomPeople(core: Core, grp: string): MentionCandidate[] {
  const out: MentionCandidate[] = [];
  for (const id of new Set([core.users.ownerId(), ...core.rooms.members(grp).map((m) => m.member)])) {
    const u = core.users.get(id);
    if (u) for (const name of new Set([u.display, u.name])) if (name) out.push({ id, name });
  }
  return out;
}
