import type { Kind, Severity } from "./constants";

// 铃铛两道 (#270): 协作 = 要我回应的会话与任务, 数据 = 推送源的指标, 告警, 报告
export const LANES = ["collab", "data"] as const;
export type Lane = (typeof LANES)[number];

// chat: 会话行 (@我, 回复我, 私聊未读) 本身就是协作; by: 发送者账号 id, 有它是账号成员发的, 没有是推送源
export type LaneMsg = { kind: Kind; by?: string; chat?: boolean };

type Origin = "member" | "source";

// 按来源分道, 不看内容; 成员发的 need_me 事件 (手动提醒) 归协作, 推送源发的归数据
const LANE_TABLE: Record<Kind, Record<Origin, Lane>> = {
  task: { member: "collab", source: "collab" },
  event: { member: "collab", source: "data" },
  metric: { member: "data", source: "data" },
  report: { member: "data", source: "data" },
};

export function laneOf(m: LaneMsg): Lane {
  if (m.chat) return "collab";
  return LANE_TABLE[m.kind][m.by ? "member" : "source"];
}

// 数据道置顶顺序: critical 最前, warning 其次, 其余按时间
export const PIN_RANK: Record<Severity, number> = { critical: 0, warning: 1, normal: 2, info: 2 };

// 数据道的一条: id 同一个指标 (来源 + 字段) 或同一个事件; group 是来源
export type DataEntry = { id: string; group: string; severity: Severity; ts: number };
export type DataGroup<T extends DataEntry> = { group: string; items: T[] };

const byPin = (a: DataEntry, b: DataEntry) => PIN_RANK[a.severity] - PIN_RANK[b.severity] || b.ts - a.ts;

// 同 id 只留最新 (指标是看板不是流), 按来源分组; 组内与组间都是严重的置顶, 再按最新时间
export function dataGroups<T extends DataEntry>(entries: readonly T[]): DataGroup<T>[] {
  const latest = new Map<string, T>();
  for (const e of entries) {
    const prev = latest.get(e.id);
    if (!prev || e.ts > prev.ts) latest.set(e.id, e);
  }
  const groups = new Map<string, T[]>();
  for (const e of [...latest.values()].sort(byPin)) groups.set(e.group, [...(groups.get(e.group) ?? []), e]);
  return [...groups.entries()].map(([group, items]) => ({ group, items })).sort((a, b) => byPin(a.items[0]!, b.items[0]!));
}

// 铃铛角标: 协作道未处理的, 加数据道里没确认的 critical; 其余数据不打扰
export function bellCount(collab: number, data: readonly { severity: Severity; acked: boolean }[]): number {
  return collab + data.filter((d) => d.severity === "critical" && !d.acked).length;
}
