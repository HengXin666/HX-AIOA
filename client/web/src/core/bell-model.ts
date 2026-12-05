import { bellCount, dataGroups, laneOf, type DataEntry, type DataGroup, type Envelope, type OverviewItem, type Severity, type TaskSnapshot } from "@hx-aioa/protocol";

// 铃铛两道 (#270) 的纯逻辑: 输入是总览各层还没处理的条目, 等我回答的任务, 有人 @我 的会话; 数据道按来源的小看板见 data-strip-model.ts
export const BELL_PARAM = "bell";
export const BELL_TABS = ["collab", "data"] as const;
export type BellTab = (typeof BELL_TABS)[number];

export type ChatAlert = { channel: string; title: string; preview: string; ts: number };
export type CollabItem = { id: string; kind: "task" | "event" | "chat"; title: string; meta: string; ts: number; channel?: string };
// src / subject 用来把事件挂到数据道里它所属的来源行 (#426)
export type DataItem = DataEntry & { title: string; sub: string; ids: string[]; channel?: string; src?: string; subject?: string };
export type BellInput = { items: OverviewItem[]; waiting: TaskSnapshot[]; chats: ChatAlert[]; channelOf: (ev: Envelope) => string | null };
export type BellModel = { collab: CollabItem[]; data: DataGroup<DataItem>[]; events: DataItem[]; count: number };

const NEED_ME = "need_me";
const REPORT_SEVERITY: Severity = "info";

const severityOf = (ev: Envelope): Severity => (ev.kind === "event" ? ev.data.severity : REPORT_SEVERITY);
const titleOf = (ev: Envelope): string => (ev.kind === "event" || ev.kind === "report" ? ev.data.title : (ev.subject ?? ""));
const summaryOf = (ev: Envelope): string => (ev.kind === "event" || ev.kind === "report" ? (ev.data.summary ?? "") : "");

export function bellModel({ items, waiting, chats, channelOf }: BellInput): BellModel {
  const collab: CollabItem[] = [];
  const data: DataItem[] = [];
  for (const it of items) {
    const ev = it.ev;
    const channel = channelOf(ev) ?? undefined;
    if (laneOf(ev) === "data") {
      data.push({ id: ev.id, group: ev.source.name, severity: severityOf(ev), ts: ev.ts, title: titleOf(ev), sub: summaryOf(ev), ids: it.ids, channel, src: ev.source.id, subject: ev.subject });
    } else if (ev.priority === NEED_ME) {
      collab.push({ id: ev.id, kind: "event", title: titleOf(ev), meta: ev.source.name, ts: ev.ts, channel });
    }
  }
  for (const t of waiting) collab.push({ id: t.id, kind: "task", title: t.prompt?.question || t.title, meta: t.agent, ts: t.updated });
  for (const c of chats) collab.push({ id: c.channel, kind: "chat", title: `${c.title} 里有人 @我`, meta: c.preview, ts: c.ts, channel: c.channel });
  collab.sort((a, b) => b.ts - a.ts);
  const groups = dataGroups(data);
  const shown = groups.flatMap((g) => g.items).map((d) => ({ severity: d.severity, acked: false }));
  return { collab, data: groups, events: groups.flatMap((g) => g.items), count: bellCount(collab.length, shown) };
}
