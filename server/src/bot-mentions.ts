import { MAX_TITLE_LENGTH, fixBareTopics, textMentions, type Envelope, type MentionCandidate, type MsgCard, type MsgCardPart } from "@hx-aioa/protocol";
import { aop } from "./aop/run";
import { isBotSource } from "./bots";
import { roomMentions } from "./chat";
import type { Core } from "./core";

/**
 * 切点 message.mention.text (#1781): 机器人 (外接 hxc_, 定时巡群与交互 Agent hxk_, 桥接回帖) 正文里手写的 "@名字" 认成真 @。
 * core: 名字是本群的人 (含群主) 才算, 记进 mentions, 名字后紧跟正文的补一个空格, 各端才画成 "@名字" 而不是 "@ 一整行"。
 * 只认人: 机器人之间仍只靠显式 --mention 交接 (#330), 免得正文提一句就互相触发。人发的与 HTML 卡片不过这个切点。
 * 同一趟再过 topic.ref.fix (#2104): 光秃 #号 是本群议题的改写成 议题#N (入库, 回合卡, 改消息三路共用)。
 */
export async function botTextMentions(core: Core, ev: Envelope): Promise<Envelope> {
  if (!wantsTextMentions(ev)) return ev;
  const text = (ev.data.summary ?? ev.data.title)!;
  const mentions = ev.mentions ?? [];
  const people = roomPeople(core, ev.channel);
  const said = async (t: string, at: string[]) => {
    const m = /[@＠]/.test(t) ? await aop.run(core, "message.mention.text", { room: ev.channel, source: ev.source, text: t, mentions: at, people }, async (x) => {
      const r = textMentions(x.text, x.people);
      return { text: r.text, mentions: [...x.mentions, ...r.ids] };
    }) : { text: t, mentions: at };
    // 切点 topic.ref.fix (#2104): 光秃 #号 是本群议题的落库前改写成 议题#N, 群里只出现一条对的, 不靠事后提示重发
    if (!m.text.includes("#")) return m;
    const f = await aop.run(core, "topic.ref.fix", { room: ev.channel, source: ev.source, text: m.text }, async (x) => fixBareTopics(x.text, (id) => core.chats.topics.get(id)?.room === x.room));
    return { text: f.text, mentions: m.mentions };
  };
  const out = await said(text, mentions);
  // 回合卡与聚合卡两端按 card.parts 画 (MsgCard.tsx, 安卓 GroupRoomParts): 每个正文段同样过切点
  const card = ev.data.card && (await cardMentions(ev.data.card, out.mentions, said));
  const all = card?.mentions ?? out.mentions;
  if (out.text === text && all.length === mentions.length && !card?.changed) return ev;
  const data = { ...ev.data, title: out.text.split("\n")[0]!.slice(0, MAX_TITLE_LENGTH) || ev.data.title, ...(card?.changed ? { card: card.card } : {}) };
  if (ev.data.summary !== undefined || out.text !== data.title) data.summary = out.text;
  const ids = roomMentions(all, () => true);
  return { ...ev, data, ...(ids.length ? { mentions: ids } : {}) };
}

type Said = (text: string, mentions: string[]) => Promise<{ text: string; mentions: string[] }>;

async function cardMentions(card: MsgCard, mentions: string[], said: Said): Promise<{ card: MsgCard; mentions: string[]; changed: boolean }> {
  let at = mentions;
  let changed = false;
  const fix = async (parts: MsgCardPart[]): Promise<MsgCardPart[]> => {
    const next: MsgCardPart[] = [];
    for (const p of parts) {
      if (p.type !== "markdown" || !/[@＠#]/.test(p.text)) {
        next.push(p);
        continue;
      }
      const r = await said(p.text, at);
      at = r.mentions;
      changed ||= r.text !== p.text;
      next.push(r.text === p.text ? p : { ...p, text: r.text });
    }
    return next;
  };
  const parts = await fix(card.parts);
  const segs: MsgCard["segs"] = card.segs ? [] : undefined;
  for (const s of card.segs ?? []) segs!.push({ ...s, parts: await fix(s.parts) });
  const next: MsgCard = { ...card, parts, ...(segs ? { segs } : {}) };
  return { card: next, mentions: at, changed };
}

/** 同步预判 (入库路径不为每条消息多等一拍): 机器人发的, 不是 HTML 卡片, 正文里有 @ 或 # (光秃议题号 #2104) 才过切点。 */
export function wantsTextMentions(ev: Envelope): ev is Envelope & { kind: "event"; channel: string } {
  if (!isBotSource(ev.source) || ev.kind !== "event" || !ev.channel || ev.data.html) return false;
  const text = ev.data.summary ?? ev.data.title;
  return (!!text && /[@＠#]/.test(text)) || !!ev.data.card;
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
