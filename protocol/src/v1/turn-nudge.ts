// 在忙时拦下 Agent 催促 (#2350 P4): 切点 agent.bridge.admit 与 agent.mention.nudge 的 core 与它们写给人和 Agent 的事实行, 两端与服务端共读
import { TURN_LABEL, turnBusy, type TurnState, type TurnView } from "./turn-state";

// 拦下的 @ 插进回合卡时间线的标记, 落定时按它找回期间拦下的话
export const NUDGE_MARK = "催促, 未转发";
// 拦下的那条 @ 的投递状态原因
export const NUDGE_HELD_REASON = "它当时在忙, 这条没单独转给它; 有新内容的在回合落定后合成一条转过去";
// 去掉 @ 与这些词后只剩标点空白就算纯催 (agent.mention.nudge 的 core)
export const NUDGE_WORDS: readonly string[] = ["你快做啊", "快做", "快点", "快一点", "赶紧", "抓紧", "尽快", "加油", "进度如何", "进度怎么样", "进度", "做完了吗", "做好了吗", "好了吗", "完成了吗", "怎么样了", "怎么样", "在吗", "还在吗", "人呢", "催一下", "催促", "跟进一下", "跟进", "继续", "请继续", "快", "催", "呢", "了吗", "吗", "啊", "吧", "哦", "嘛", "请", "麻烦", "一下", "了", "ping", "status", "hurry", "asap", "please", "continue"];
const NUDGE_MAX = 400;
const SECOND_MS = 1000;
const MINUTE_S = 60;
const HOUR_S = 3600;
// 拦下重复派单 (#2403): 在忙之外, 问不清网关忙闲 (疑似掉线) 也拦, 落定后合成一条, 不靠 Agent 猜它闲没闲
const turnHold = (s: TurnState): boolean => turnBusy(s) || s === "stale";
const RE_MENTION = /@\S+/g;
const RE_FILLER = /[\s\p{P}\p{S}]+/gu;
const RE_ESCAPE = /[.*+?^${}()|[\]\\]/g;
const RE_WORDS = new RegExp([...NUDGE_WORDS].sort((a, b) => b.length - a.length).map((w) => w.replace(RE_ESCAPE, "\\$&")).join("|"), "gi");

export type NudgeFrom = { id: string; name: string; receipt: boolean };
// 拦不拦要的事实: from 是发 @ 的 Agent (令牌来源才有), turn 是它在本群这一回合 (turnStateOf, 已按需核实过), name 是被 @ 的 Agent 在本群的名字
export type NudgeFacts = { from: NudgeFrom; turn: TurnView; name: string; now: number };
export type BridgeAdmitIn = { channel: string; busy: string[]; queue: string[]; slots: number; nudge?: NudgeFacts };
// held 有值就是拦下不转发 (空串是拦下但不回状态行), 没有时按 admit 放行或排队
export type BridgeAdmitOut = { admit: boolean; held?: string };
export type NudgeItem = { seq: number; from: string; name: string; text: string };

/** 多久之前: 不到 1 分写秒, 不到 1 小时写分, 否则写小时。 */
export function nudgeAgo(ms: number): string {
  const s = Math.max(0, Math.round(ms / SECOND_MS));
  return s < MINUTE_S ? `${s} 秒前` : s < HOUR_S ? `${Math.floor(s / MINUTE_S)} 分前` : `${Math.floor(s / HOUR_S)} 小时前`;
}

/** 当场回给发 @ 的 Agent 的一行事实: "A 工作中, 心跳 20 秒前, 第 3 段, 没有转发; 回合落定时回执会 @ 你" (不是回执收件人时不写后半句)。 */
export function nudgeHeldLine(name: string, v: TurnView, now: number, receipt: boolean): string {
  const facts = [`${name} ${TURN_LABEL[v.state]}`, `心跳 ${nudgeAgo(now - v.beat)}`, ...(v.seg ? [`第 ${v.seg} 段`] : []), "没有转发"];
  return `${facts.join(", ")}${receipt ? "; 回合落定时回执会 @ 你" : ""}`;
}

/** 有没有新内容: 去掉 @, 常见催促词与标点后还剩字。 */
export const nudgeHasNews = (text: string): boolean => text.replace(RE_MENTION, " ").replace(RE_WORDS, " ").replace(RE_FILLER, "").length > 0;

const clip = (s: string): string => {
  const t = s.replace(RE_MENTION, "").replace(/\s+/g, " ").trim();
  return t.length > NUDGE_MAX ? `${t.slice(0, NUDGE_MAX)}…` : t;
};

/** 落定后合成的一条: "期间收到 N 条:" 下每条一行 "- 谁: 说了什么" (去掉 @), 只写事实。 */
export const nudgeDigest = (items: readonly Pick<NudgeItem, "name" | "text">[]): string => [`期间收到 ${items.length} 条:`, ...items.map((x) => `- ${x.name}: ${clip(x.text)}`)].join("\n");

/** 切点 agent.bridge.admit 的 core: Agent 发的 @ 遇它在本群的回合在忙 (排队中, 收到, 工作中, 回复中) 或疑似掉线 (#2403) 就拦下并回状态行; 否则同群在跑放行 (人的话追加进在跑回合, #723), 坑满或前面有别的群排队就排队, 否则放行。 */
export function bridgeAdmitCore(y: BridgeAdmitIn): BridgeAdmitOut {
  const n = y.nudge;
  if (n && turnHold(n.turn.state)) return { admit: false, held: nudgeHeldLine(n.name, n.turn, n.now, n.from.receipt) };
  return { admit: y.busy.includes(y.channel) || (y.busy.length < y.slots && (!y.queue.length || y.queue[0] === y.channel)) };
}

/** 切点 agent.mention.nudge 的 core: 期间拦下的话里有新内容的留下 (纯催丢弃), 合成一条; keep 是留下的几条的 seq, 都是纯催时 keep 空, text 空。 */
export function nudgeCore(items: readonly NudgeItem[]): { keep: number[]; text: string } {
  const kept = items.filter((x) => nudgeHasNews(x.text));
  return kept.length ? { keep: kept.map((x) => x.seq), text: nudgeDigest(kept) } : { keep: [], text: "" };
}

/** 回合卡时间线上那一条: "催促, 未转发: 原话"; 落定时按标记认回。 */
export const nudgeNote = (text: string): string => `${NUDGE_MARK}: ${text}`;
export const isNudgeNote = (p: { type: string; text?: string; ins?: number }): boolean => p.type === "note" && !!p.ins && !!p.text?.startsWith(NUDGE_MARK);
