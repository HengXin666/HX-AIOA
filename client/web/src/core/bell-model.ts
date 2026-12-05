import { bellCount, dataGroups, laneOf, METRIC_FIELDS, type DataEntry, type DataGroup, type Envelope, type MetricLatest, type OverviewItem, type Severity, type TaskSnapshot } from "@hx-aioa/protocol";

// 铃铛两道 (#270) 的纯逻辑: 输入是总览各层还没处理的条目, 等我回答的任务, 有人 @我 的会话, 指标最新值
export const BELL_PARAM = "bell";
export const BELL_TABS = ["collab", "data"] as const;
export type BellTab = (typeof BELL_TABS)[number];

export type ChatAlert = { channel: string; title: string; preview: string; ts: number };
export type CollabItem = { id: string; kind: "task" | "event" | "chat"; title: string; meta: string; ts: number; channel?: string };
export type DataItem = DataEntry & { title: string; sub: string; value?: string; ids: string[]; channel?: string };
export type BellInput = { items: OverviewItem[]; waiting: TaskSnapshot[]; chats: ChatAlert[]; metrics: Record<string, MetricLatest>; channelOf: (ev: Envelope) => string | null };
export type BellModel = { collab: CollabItem[]; data: DataGroup<DataItem>[]; count: number };

const NEED_ME = "need_me";
const REPORT_SEVERITY: Severity = "info";
const METRIC_SEVERITY: Severity = "normal";

const severityOf = (ev: Envelope): Severity => (ev.kind === "event" ? ev.data.severity : REPORT_SEVERITY);
const titleOf = (ev: Envelope): string => (ev.kind === "event" || ev.kind === "report" ? ev.data.title : (ev.subject ?? ""));
const summaryOf = (ev: Envelope): string => (ev.kind === "event" || ev.kind === "report" ? (ev.data.summary ?? "") : "");

function metricItems(metrics: Record<string, MetricLatest>): DataItem[] {
  return Object.entries(metrics).flatMap(([subject, m]) =>
    Object.entries(m.values).map(([field, v]) => ({
      id: `${subject}|${field}`,
      group: subject,
      severity: METRIC_SEVERITY,
      ts: m.ts,
      title: METRIC_FIELDS[field]?.name ?? field,
      sub: "",
      value: `${v}${m.units?.[field] ?? METRIC_FIELDS[field]?.unit ?? ""}`,
      ids: [],
    })),
  );
}

export function bellModel({ items, waiting, chats, metrics, channelOf }: BellInput): BellModel {
  const collab: CollabItem[] = [];
  const data: DataItem[] = metricItems(metrics);
  for (const it of items) {
    const ev = it.ev;
    const channel = channelOf(ev) ?? undefined;
    if (laneOf(ev) === "data") {
      data.push({ id: ev.id, group: ev.source.name, severity: severityOf(ev), ts: ev.ts, title: titleOf(ev), sub: summaryOf(ev), ids: it.ids, channel });
    } else if (ev.priority === NEED_ME) {
      collab.push({ id: ev.id, kind: "event", title: titleOf(ev), meta: ev.source.name, ts: ev.ts, channel });
    }
  }
  for (const t of waiting) collab.push({ id: t.id, kind: "task", title: t.prompt?.question || t.title, meta: t.agent, ts: t.updated });
  for (const c of chats) collab.push({ id: c.channel, kind: "chat", title: `${c.title} 里有人 @我`, meta: c.preview, ts: c.ts, channel: c.channel });
  collab.sort((a, b) => b.ts - a.ts);
  const groups = dataGroups(data);
  const shown = groups.flatMap((g) => g.items).map((d) => ({ severity: d.severity, acked: false }));
  return { collab, data: groups, count: bellCount(collab.length, shown) };
}
