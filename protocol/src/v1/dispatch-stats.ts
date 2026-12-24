// 按群调度统计 (#1159): 群里 @ 网关 Agent (桥接转发, ctx_bridge) 近 3 天按群归总, 打开时服务端现算, 不建表不轮询
import { API_V1 } from "./constants";
import { PATH_CTX, ctxBridgeTurnOpen, type CtxBridgeRow } from "./ctx";

export const PATH_DISPATCH_STATS = `${API_V1}/dispatch/stats`;
export const PATH_CTX_DISPATCH_STATS = `${PATH_CTX}/dispatch/stats`;
export const DISPATCH_STATS_WINDOW_MS = 3 * 86_400_000;
// sent: 窗口内收到的 @ (一条 @ 转给一个 Agent 算一次); done / failed / timeout: 其中已回完, 失败, 等回调超时的; running: 此刻在跑 (含排队) 的 Agent 数, 不限窗口; queued: 其中排队的转发
export type DispatchStatsCount = { sent: number; done: number; failed: number; timeout: number; running: number; queued: number };
export type DispatchStatsRoom = DispatchStatsCount & { room: string; name: string };
export type RoomDispatchStats = { since: number; now: number; windowMs: number; rooms: DispatchStatsRoom[] };
// 统计读的一行转发: 群, 哪把令牌, 状态与时间
export type DispatchStatsRow = Pick<CtxBridgeRow, "state" | "at" | "done"> & { room: string; gid: string };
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

const zero = (): DispatchStatsCount => ({ sent: 0, done: 0, failed: 0, timeout: 0, running: 0, queued: 0 });
const SETTLED: Partial<Record<CtxBridgeRow["state"], "done" | "failed">> = { replied: "done", failed: "failed" };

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
    const settled = SETTLED[r.state];
    if (settled) c[settled]++;
    else if (!open) c.timeout++;
  }
  for (const [room, gids] of busy) of(room).running = gids.size;
  return out;
}

/** 两端本地刷新 "在跑": 推送里本群 typing 的工作状态 (桥接 Agent 才带 work), 按 Agent 去重。 */
export const dispatchRunningOf = (typing: readonly { id: string; work?: unknown }[], working: (e: { id: string; work?: unknown }) => boolean): number => new Set(typing.filter((e) => e.work && working(e)).map((e) => e.id)).size;
