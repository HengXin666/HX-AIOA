import { API_V1 } from "./constants";
import type { Parsed } from "./event";
import type { OverviewItem } from "./frames";
import { laneOf } from "./lane";
import type { CtxGrantLocal } from "./agent-local";
import type { TaskSnapshot } from "./task";
import type { TopicGate } from "./topic-tree";

// "需要我" 只有一个入口 (#2426 L7): Web 侧栏顶部, 安卓总线底栏; 两端与服务端都经 needMeCollectCore (切点 need_me.collect) 合并去重
// 五类: gate 等主人评审的关卡, task 等我回答的任务 (blocked 的回合与 failed:budget / stalled 都以等待中的任务出现), event 成员发的需要我事件, ask 等回答的提问, mention @我未读
export const NEED_ME_KINDS = ["gate", "task", "event", "ask", "mention"] as const;
export type NeedMeKind = (typeof NEED_ME_KINDS)[number];
// 排序: 要拍板的在前
const RANK: Record<NeedMeKind, number> = { gate: 0, task: 1, ask: 2, event: 3, mention: 4 };
// id 前缀两端同: g:<议题 id>, t:<任务 id>, e:<事件 id>, a:<提问 id>, m:<群>
export const NEED_ME_ID_PREFIX: Record<NeedMeKind, string> = { gate: "g:", task: "t:", event: "e:", ask: "a:", mention: "m:" };
export type NeedMeItem = { id: string; kind: NeedMeKind; title: string; at: number; channel?: string; topic?: number };

// 分诊状态存服务端 (ia.md G5): 部署设置的一个键, 改了经 settings 帧推给所有端, 一端处理掉另一端同步消失
export const NEED_ME_TRIAGE_SETTING = "needMeTriage";
export const NEED_ME_TRIAGE_ACTS = ["done", "later"] as const;
export type NeedMeTriageAct = (typeof NEED_ME_TRIAGE_ACTS)[number];
// later 到 until 再出现; done 只藏这一件, 同 id 有新动静 (at 晚于分诊时间) 再出现
export type NeedMeTriageMark = { act: NeedMeTriageAct; at: number; until?: number };
export type NeedMeTriage = Record<string, NeedMeTriageMark>;
// 一份最多记这么多条, 超了丢最旧的; 一条约 60 字节, 远在设置单键上限内
export const NEED_ME_TRIAGE_MAX = 300;
export const PATH_NEED_ME = `${API_V1}/need-me`;
export type NeedMeList = { items: NeedMeItem[]; total: number };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const timeOk = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;

/** 设置里的分诊表: 只收合法项, 超过上限留最新的。 */
export function parseNeedMeTriage(raw: unknown): Parsed<NeedMeTriage> {
  if (!isObj(raw)) return { ok: false, error: "须是 id 到分诊的对象" };
  const rows: [string, NeedMeTriageMark][] = [];
  for (const [id, m] of Object.entries(raw)) {
    if (!id || id.length > 200 || !isObj(m)) return { ok: false, error: `分诊 ${id.slice(0, 40)} 不对` };
    if (!(NEED_ME_TRIAGE_ACTS as readonly unknown[]).includes(m.act) || !timeOk(m.at)) return { ok: false, error: `分诊 ${id.slice(0, 40)} 的 act 只能是 done / later, at 是毫秒时间` };
    if (m.until !== undefined && !timeOk(m.until)) return { ok: false, error: `分诊 ${id.slice(0, 40)} 的 until 是毫秒时间` };
    rows.push([id, { act: m.act as NeedMeTriageAct, at: m.at, ...(m.until !== undefined ? { until: m.until as number } : {}) }]);
  }
  rows.sort((a, b) => b[1].at - a[1].at);
  return { ok: true, value: Object.fromEntries(rows.slice(0, NEED_ME_TRIAGE_MAX)) };
}

/** 记一笔分诊, 返回新表 (整份写回设置)。 */
export function needMeTriageWith(cur: NeedMeTriage, id: string, act: NeedMeTriageAct, now: number, laterMs = 0): NeedMeTriage {
  const mark: NeedMeTriageMark = act === "later" ? { act, at: now, until: now + laterMs } : { act, at: now };
  const r = parseNeedMeTriage({ ...cur, [id]: mark });
  return r.ok ? r.value : cur;
}

/** 这一件被分诊藏起来了吗: done 藏到它有新动静, later 藏到 until。 */
export function needMeHidden(item: Pick<NeedMeItem, "id" | "at">, triage: NeedMeTriage, now: number): boolean {
  const m = triage[item.id];
  if (!m) return false;
  return m.act === "later" ? (m.until ?? 0) > now : item.at <= m.at;
}

/** 切点 need_me.collect 的 core: 五类合并, 同 id 只留最新, 去掉分诊藏起来的, 按 关卡 → 任务 → 提问 → 事件 → @我, 同类新的在前。 */
export function needMeCollectCore(x: { items: readonly NeedMeItem[]; triage: NeedMeTriage; now: number }): { items: NeedMeItem[] } {
  const byId = new Map<string, NeedMeItem>();
  for (const it of x.items) {
    const old = byId.get(it.id);
    if (!old || it.at > old.at) byId.set(it.id, it);
  }
  const items = [...byId.values()].filter((it) => !needMeHidden(it, x.triage, x.now)).sort((a, b) => RANK[a.kind] - RANK[b.kind] || b.at - a.at);
  return { items };
}

/** 等我回答的任务算一件 (等待中); 任务的 need_me 事件与任务是同一件, 只按任务算。 */
export const needMeOfTask = (t: TaskSnapshot): NeedMeItem | null =>
  t.state === "waiting" ? { id: `${NEED_ME_ID_PREFIX.task}${t.id}`, kind: "task", title: t.prompt?.question?.trim() || t.title, at: t.updated, ...(t.channel ? { channel: t.channel } : {}) } : null;

/** 总览需要我层的一条事件算一件; 任务事件跳过, 推送源的 (数据道, 如验证码) 走铃铛数据道不算, 群里已读到的不算 (read 是本人在该群的已读位置, 与两端口径同)。 */
export function needMeOfEvent(it: OverviewItem, read = 0): NeedMeItem | null {
  const ev = it.ev;
  if (ev.kind === "task" || laneOf({ kind: ev.kind, by: ev.by }) === "data") return null;
  if (ev.seq > 0 && ev.seq <= read) return null;
  const d = ev.data as { title?: unknown; text?: unknown } | undefined;
  const title = typeof d?.title === "string" && d.title ? d.title : typeof d?.text === "string" ? d.text.slice(0, 80) : ev.kind;
  return { id: `${NEED_ME_ID_PREFIX.event}${ev.id}`, kind: "event", title, at: ev.ts, ...(ev.channel ? { channel: ev.channel } : {}) };
}

/** 议题关卡待评审算一件。 */
export const needMeOfGate = (t: { id: number; room: string; title: string; last: number; gate?: TopicGate }): NeedMeItem | null =>
  t.gate?.state === "pending" ? { id: `${NEED_ME_ID_PREFIX.gate}${t.id}`, kind: "gate", title: t.title, at: t.last, channel: t.room, topic: t.id } : null;

/** 本地 Agent 上报要人 (ctx status --blocked need_human) 算一件提问 (#2544): id a:l:<令牌 id>, 标题带名字与它说的那句; 上报时带了群 (--room) 点开去那个群; 解除阻塞 (--unblock 或换了原因) 就不再算。 */
export const needMeOfLocal = (g: { id: string; name: string; created: number; local?: CtxGrantLocal }): NeedMeItem | null => {
  const b = g.local?.blocked;
  if (b?.reason !== "need_human") return null;
  const room = g.local?.blockedRoom;
  return { id: `${NEED_ME_ID_PREFIX.ask}l:${g.id}`, kind: "ask", title: `${g.name} 要人: ${b.detail?.trim() || "等你回话"}`, at: g.local?.blockedAt ?? g.created, ...(room ? { channel: room } : {}) };
};
