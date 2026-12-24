import { bellCount, dataGroups, DM_PROJECT_ID, laneOf, navHref, type ChatMeta, type DataEntry, type DataGroup, type Envelope, type NavTarget, type OverviewItem, type Severity, type TaskSnapshot } from "@hx-aioa/protocol";
import { link } from "../app/router";
import type { Message } from "./notify-model";

// 铃铛两道 (#270) 的纯逻辑: 输入是总览各层还没处理的条目, 等我回答的任务, 有人 @我 的会话; 数据道是总览, 只有严重 / 警告事件成行 (#582, 对齐安卓 #574)
export const BELL_PARAM = "bell";
export const BELL_TABS = ["collab", "data"] as const;
export type BellTab = (typeof BELL_TABS)[number];

// seq 是最新一条 @我 的序号, 点开停在那条
export type ChatAlert = { channel: string; title: string; preview: string; ts: number; seq?: number };
// go 决定按钮写 看会话 / 看任务 / 打开; href 与它同源, 点开就是条目说的那一页 (#1149)
export type CollabGo = "chat" | "task" | "open";
export type CollabItem = { id: string; kind: "task" | "event" | "chat"; title: string; meta: string; ts: number; channel?: string; seq?: number; open?: NavTarget; href: string; go: CollabGo };
// seq 是事件在所在群里的序号, 点开时跳到那条消息
export type DataItem = DataEntry & { title: string; sub: string; ids: string[]; channel?: string; seq: number };
export type BellInput = { items: OverviewItem[]; waiting: TaskSnapshot[]; chats: ChatAlert[]; channelOf: (ev: Envelope) => string | null; taskChannel?: Record<string, string> };
export type BellModel = { collab: CollabItem[]; data: DataGroup<DataItem>[]; events: DataItem[] };
// 数据道: overview 为真 (在私聊, 不属于任何项目) 时告警下面接全局总览, 否则只列本项目的告警; badge 是没确认的严重事件数
export type DataLane = { alerts: DataItem[]; overview: boolean; badge: number };

const NEED_ME = "need_me";
const REPORT_SEVERITY: Severity = "info";
const CRITICAL: Severity = "critical";
const ALERT_SEVERITIES: ReadonlySet<Severity> = new Set<Severity>([CRITICAL, "warning"]);

const severityOf = (ev: Envelope): Severity => (ev.kind === "event" ? ev.data.severity : REPORT_SEVERITY);
const titleOf = (ev: Envelope): string => (ev.kind === "event" || ev.kind === "report" ? ev.data.title : (ev.subject ?? ""));
const openOf = (ev: Envelope): NavTarget | undefined => (ev.kind === "event" ? ev.data.open : undefined);
const chatHref = (channel: string, seq?: number): string => (seq ? link("chat", channel, String(seq)) : link("chat", channel));
const summaryOf = (ev: Envelope): string => (ev.kind === "event" || ev.kind === "report" ? (ev.data.summary ?? "") : "");

// 会话行的来源: 群资料与本地有的消息, preview / ts 是最后一条
export type ChatSource = { chat: ChatMeta; title: string; msgs: readonly Message[]; preview: string; ts: number };

/** 会话行只收真 @我 / @全体 且有提醒未读的 (与安卓 NeedMe.kt atMe && alerts > 0 同); 推送源 need_me, 自己 Agent 的发言另有去处, 不冒充 "有人 @我"。 */
export function atMeChats(list: readonly ChatSource[], uid: string, alertsOf: (c: ChatMeta, msgs: readonly Message[]) => number, atMe: (m: Message) => boolean): ChatAlert[] {
  return list.flatMap(({ chat, title, msgs, preview, ts }) => {
    const hit = msgs.filter((m) => m.seq > (chat.read ?? 0) && !m.deleted && m.by !== uid && atMe(m)).at(-1);
    return hit && alertsOf(chat, msgs) > 0 ? [{ channel: chat.channel, title, preview, ts, seq: hit.seq }] : [];
  });
}

export function bellModel({ items, waiting, chats, channelOf, taskChannel = {} }: BellInput): BellModel {
  const collab: CollabItem[] = [];
  const data: DataItem[] = [];
  for (const it of items) {
    const ev = it.ev;
    const channel = channelOf(ev) ?? undefined;
    if (laneOf(ev) === "data") {
      data.push({ id: ev.id, group: ev.source.name, severity: severityOf(ev), ts: ev.ts, title: titleOf(ev), sub: summaryOf(ev), ids: it.ids, channel, seq: ev.seq });
    } else if (ev.priority === NEED_ME) {
      const open = openOf(ev);
      const seq = ev.seq || undefined;
      const target = open ? navHref(open) : "";
      collab.push({ id: ev.id, kind: "event", title: titleOf(ev), meta: ev.source.name, ts: ev.ts, channel, seq, ...(target ? { open } : {}), href: target || (channel ? chatHref(channel, seq) : ""), go: target ? "open" : "chat" });
    }
  }
  for (const t of waiting) {
    const ch = taskChannel[t.id];
    collab.push({ id: t.id, kind: "task", title: t.prompt?.question || t.title, meta: t.agent, ts: t.updated, channel: ch, href: ch ? link("chat", ch) : link("agent"), go: "task" });
  }
  for (const c of chats) collab.push({ id: c.channel, kind: "chat", title: `${c.title} 里有人 @我`, meta: c.preview, ts: c.ts, channel: c.channel, seq: c.seq, href: chatHref(c.channel, c.seq), go: "chat" });
  collab.sort((a, b) => b.ts - a.ts);
  const groups = dataGroups(data);
  return { collab, data: groups, events: groups.flatMap((g) => g.items) };
}

/** 数据道归哪个项目 (与安卓 ownsActivity 同): 群在项目里的归那个项目; 没有群或群不在任何项目里 (projectOf 为 null) 的归私聊, 不能哪儿都看不到。 */
export function dataLane(events: DataItem[], current: string, projectOf: (channel: string) => string | null): DataLane {
  const home = (d: DataItem): string => (d.channel ? projectOf(d.channel) : null) ?? DM_PROJECT_ID;
  const alerts = events.filter((d) => ALERT_SEVERITIES.has(d.severity) && home(d) === current);
  return { alerts, overview: current === DM_PROJECT_ID, badge: alerts.filter((d) => d.severity === CRITICAL).length };
}

/** 铃铛角标: 协作未处理数 + 数据道里 (已按项目筛过) 没确认的严重数, 与安卓岛上的数同算法。 */
export const bellTotal = (model: BellModel, lane: DataLane): number =>
  bellCount(
    model.collab.length,
    lane.alerts.map((d) => ({ severity: d.severity, acked: false })),
  );
