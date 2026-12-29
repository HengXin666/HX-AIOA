// 按群调度统计 (#1159): 群里 @ 网关 Agent (桥接转发, ctx_bridge) 近 3 天按群归总, 打开时服务端现算, 不建表不轮询
import { API_V1 } from "./constants";
import { PATH_CTX, type CtxBridgeRow } from "./ctx";
import { ctxBridgeTurnOpen } from "./turn-work";
import { DISPATCH_PER, DISPATCH_PREV_LABEL, bridgeFailKind, emptyFailCounts, type DispatchFailKind } from "./dispatch-fail";
import { QUANT_HOUR_MS, QUANT_NO_BASE, quantLine, quantNum, quantPct, type QuantDayBody, type QuantLine } from "./quant";

export const PATH_DISPATCH_STATS = `${API_V1}/dispatch/stats`;
export const PATH_CTX_DISPATCH_STATS = `${PATH_CTX}/dispatch/stats`;
export const DISPATCH_STATS_WINDOW_MS = 3 * 86_400_000;
// sent: 窗口内收到的 @ (一条 @ 转给一个 Agent 算一次); done / failed / timeout: 其中已回完, 失败, 超时的 (#1736: 超时含落定原因是超时的, 与派活没接成同一分类 bridgeFailKind, failed 不再含超时); running: 此刻在跑 (含排队) 的 Agent 数, 不限窗口; queued: 其中排队的转发
// kinds: 没接成按派活没接成四类分 (超时那类等于 timeout), 失败里认不出类的 (网络, 发送, 令牌失效) 不进四类
export type DispatchStatsCount = { sent: number; done: number; failed: number; timeout: number; running: number; queued: number; kinds: Record<DispatchFailKind, number> };
export type DispatchStatsRoom = DispatchStatsCount & { room: string; name: string };
// 窗口合计 (#1736): 只含看的人看得到的群; prev 是紧挨着的上一个 3 天 (按整点, 每日汇总求和), 没有记录时不带; quant 是归一后的几行 (每次派活, 分子分母同屏, 派活量差得多不比)
export type DispatchStatsTotals = Pick<DispatchStatsCount, "sent" | "done" | "failed" | "timeout" | "kinds">;
export type RoomDispatchStats = { since: number; now: number; windowMs: number; rooms: DispatchStatsRoom[]; totals?: DispatchStatsTotals; prev?: DispatchStatsTotals; quant?: QuantLine[] };
// 统计读的一行转发: 群, 哪把令牌, 状态与时间, 落定原因 (分超时与四类)
export type DispatchStatsRow = Pick<CtxBridgeRow, "state" | "at" | "done"> & { room: string; gid: string; reason?: string };
export const DISPATCH_STATS_COLUMNS = [
  { key: "sent", label: "派活" },
  { key: "done", label: "完成" },
  { key: "failed", label: "失败" },
  { key: "timeout", label: "超时" },
  { key: "running", label: "在跑" },
] as const satisfies readonly { key: keyof DispatchStatsCount; label: string }[];
export const DISPATCH_STATS_TITLE = "调度统计";
export const dispatchStatsAsOf = (now: number): string => {
  const d = new Date(now);
  const p = (n: number) => String(n).padStart(2, "0");
  return `近 3 天 · 截至 ${p(d.getHours())}:${p(d.getMinutes())}`;
};
export const dispatchQueuedText = (n: number): string => (n ? `排队 ${n}` : "");

const zero = (): DispatchStatsCount => ({ sent: 0, done: 0, failed: 0, timeout: 0, running: 0, queued: 0, kinds: emptyFailCounts() });
export type DispatchOutcome = { end: "open" | "done" | "failed" | "timeout"; kind?: DispatchFailKind };

/** 一行转发的结局 (#1736 单一口径): 开着没过期是 open; 回完是 done; 落定失败按 bridgeFailKind 分, 超时类记 timeout; 开着过了回调截止也是 timeout。 */
export function dispatchOutcome(r: DispatchStatsRow, now: number): DispatchOutcome {
  if (r.state === "replied") return { end: "done" };
  if (r.state === "failed") {
    const kind = bridgeFailKind(r.reason ?? "");
    return kind ? { end: kind === "timeout" ? "timeout" : "failed", kind } : { end: "failed" };
  }
  return ctxBridgeTurnOpen({ ...r, reason: "" }, now) || r.state === "queued" ? { end: "open" } : { end: "timeout", kind: "timeout" };
}

function tally(c: Pick<DispatchStatsCount, "done" | "failed" | "timeout" | "kinds">, o: DispatchOutcome): void {
  if (o.end !== "open") c[o.end]++;
  if (o.kind) c.kinds[o.kind]++;
}

/** 按群归总: 超时与在跑只按协议 ctxBridgeTurnOpen 判, 与群里 "工作中" 胶囊同一口径; 在跑按 Agent 去重 (排队的也算, 胶囊里它是工作中)。 */
export function dispatchStatsCount(rows: readonly DispatchStatsRow[], since: number, now: number): Map<string, DispatchStatsCount> {
  const out = new Map<string, DispatchStatsCount>();
  const busy = new Map<string, Set<string>>();
  const of = (room: string) => out.get(room) ?? out.set(room, zero()).get(room)!;
  for (const r of rows) {
    const open = ctxBridgeTurnOpen({ ...r, reason: "" }, now) || r.state === "queued";
    if (open) (busy.get(r.room) ?? busy.set(r.room, new Set()).get(r.room)!).add(r.gid);
    if (r.state === "queued") of(r.room).queued++;
    if (r.at <= since) {
      if (open) of(r.room);
      continue;
    }
    const c = of(r.room);
    c.sent++;
    tally(c, dispatchOutcome(r, now));
  }
  for (const [room, gids] of busy) of(room).running = gids.size;
  return out;
}

/** 两端本地刷新 "在跑": 推送里本群 typing 的工作状态 (桥接 Agent 才带 work), 按 Agent 去重。 */
export const dispatchRunningOf = (typing: readonly { id: string; work?: unknown }[], working: (e: { id: string; work?: unknown }) => boolean): number => new Set(typing.filter((e) => e.work && working(e)).map((e) => e.id)).size;

// 每日汇总 (#1736) 一小时的计数数组: 派活, 完成, 失败, 超时, 再接四类里除超时外的三类
export const DISPATCH_DAY_KINDS = ["policy_refused", "no_workspace", "no_quota"] as const satisfies readonly DispatchFailKind[];
export const DISPATCH_DAY_WIDTH = 4 + DISPATCH_DAY_KINDS.length;
export const dispatchDayVec = (c: DispatchStatsTotals): number[] => [c.sent, c.done, c.failed, c.timeout, ...DISPATCH_DAY_KINDS.map((k) => c.kinds?.[k] ?? 0)];
export function dispatchTotalsOf(v: readonly number[]): DispatchStatsTotals {
  const kinds = emptyFailCounts();
  DISPATCH_DAY_KINDS.forEach((k, i) => (kinds[k] = v[4 + i] ?? 0));
  kinds.timeout = v[3] ?? 0;
  return { sent: v[0] ?? 0, done: v[1] ?? 0, failed: v[2] ?? 0, timeout: v[3] ?? 0, kinds };
}

/** 一天的汇总体: 按派出时刻落在这天的行, 群 -> 第几小时 -> 计数数组; 口径同 dispatchStatsCount。 */
export function dispatchDayBody(rows: readonly DispatchStatsRow[], dayStart: number, now: number): QuantDayBody {
  const out: QuantDayBody = {};
  for (const r of rows) {
    const h = Math.floor((r.at - dayStart) / QUANT_HOUR_MS);
    if (h < 0 || h > 23) continue;
    const c = { sent: 1, done: 0, failed: 0, timeout: 0, kinds: emptyFailCounts() };
    tally(c, dispatchOutcome(r, now));
    const v = dispatchDayVec(c);
    const room = (out[r.room] ??= {});
    room[h] = (room[h] ?? new Array<number>(DISPATCH_DAY_WIDTH).fill(0)).map((n, i) => n + v[i]!);
  }
  return out;
}

/** 看得到的群合计。 */
export function dispatchTotals(rooms: readonly DispatchStatsTotals[]): DispatchStatsTotals {
  return dispatchTotalsOf(rooms.map(dispatchDayVec).reduce((t, v) => t.map((n, i) => n + v[i]!), new Array<number>(DISPATCH_DAY_WIDTH).fill(0)));
}


/** 两行 (#1736 重做): 完成率 = 完成 / 派活, 没接成率 = (失败 + 超时) / 派活, 分子分母同屏; 上一个 3 天只在派活量差不多时比; 窗口里没派活时不给。 */
export function dispatchQuant(cur: DispatchStatsTotals, prev?: DispatchStatsTotals): QuantLine[] {
  if (!cur.sent) return [];
  const rows: [string, string, string, (t: DispatchStatsTotals) => number, "up" | "down"][] = [
    ["doneRate", "完成率", "次完成", (t) => t.done, "up"],
    ["missRate", "没接成率", "次没接成", (t) => t.failed + t.timeout, "down"],
  ];
  return rows.map(([key, label, numUnit, num, better]) =>
    quantLine({ key, label, kind: "rate", better, numUnit, ...DISPATCH_PER, cur: { num: num(cur), den: cur.sent }, ...(prev ? { base: { label: DISPATCH_PREV_LABEL, frac: { num: num(prev), den: prev.sent } } } : {}) }, QUANT_NO_BASE),
  );
}

/** 表格 "完成" 一格带本群完成率, 分子分母同屏: "956 / 1,158 (82.6%)"; 各群派活量不同, 只看各自的率。 */
export const dispatchDoneText = (r: Pick<DispatchStatsCount, "done" | "sent">): string => (r.sent ? `${quantNum(r.done)} / ${quantNum(r.sent)} (${quantPct(r.done / r.sent)})` : String(r.done));
