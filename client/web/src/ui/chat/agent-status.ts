import { CTX_WORK_LABEL, agentAccess, type ChatAgent, type CtxWork } from "@hx-aioa/protocol";
import { shortTime } from "../ChatList";

// 云 Agent 的状态 (对照安卓 agents/AgentStatus.kt): 以它实际在不在干活为准。
// joined 是最近一次报到, active 是最近一次用 key 拉消息 / 发消息 (#129); pending 只说明专属指令变了、它还没重新报到,
// 云 Agent 下次拉指令时会自己换上, 所以只作附注, 不再盖过 "活跃" 显示成 "待报到"。
export type AgentStatus = { key: "working" | "listening" | "active" | "idle" | "new" | "broken"; label: string; dot: "success" | "info" | "muted" | "warning" | "destructive"; line: string; note?: string };

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// 一天内动过算活跃: 云 Agent 多是定时跑, 间隔从几分钟到几小时
const ACTIVE_MS = DAY;

export function ago(ts: number, now = Date.now()): string {
  const d = Math.max(0, now - ts);
  if (d < MINUTE) return "刚刚";
  if (d < HOUR) return `${Math.floor(d / MINUTE)} 分钟前`;
  if (d < DAY) return `${Math.floor(d / HOUR)} 小时前`;
  if (d < 7 * DAY) return `${Math.floor(d / DAY)} 天前`;
  return shortTime(ts);
}

// work: presence 里它此刻的工作状态 (#1490), 只有真在干活才写工作中; 活跃只说明 24 小时内动过, 不当工作中
export function agentStatus(a: ChatAgent, listening: boolean, now = Date.now(), work?: CtxWork): AgentStatus {
  // 跑不起来的中间态 (#201) 盖过活跃: 旧密钥的活跃时间不代表它现在还能干活
  const bad = agentAccess(a, now, listening).issues.find((i) => i.level === "error");
  if (bad) return { key: "broken", label: "需处理", dot: "destructive", line: bad.title, note: bad.detail };
  const seen = Math.max(a.active ?? 0, a.joined ?? 0);
  const note = a.pending && seen ? "指令有更新, 它下次拉取时自动换上" : undefined;
  const where = a.client ? ` · ${a.client}` : "";
  if (work?.state === "working") return { key: "working", label: CTX_WORK_LABEL.working, dot: "success", line: work.live || `正在干活${where}`, ...(note ? { note } : {}) };
  if (listening) return { key: "listening", label: "在听", dot: "success", line: `正在监听${where}`, ...(note ? { note } : {}) };
  if (!seen) return { key: "new", label: "未报到", dot: "warning", line: "还没报到, 把接入语发给它" };
  if (now - seen < ACTIVE_MS) return { key: "active", label: "活跃", dot: "info", line: `${ago(seen, now)}活跃${where}`, ...(note ? { note } : {}) };
  return { key: "idle", label: "空闲", dot: "muted", line: `${ago(seen, now)}活跃${where}`, ...(note ? { note } : {}) };
}

/** 列表行次行里接在种类后的说明 (#600): 在听已由行尾胶囊说明, 次行不再写一遍; 胶囊放不下的 (多久前活跃, 原因, 附注) 照旧。 */
export function rowParts(st: AgentStatus, next = ""): string[] {
  return [st.key === "listening" ? "" : st.line, next, st.note ?? ""].filter(Boolean);
}
