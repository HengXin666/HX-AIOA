// 桥接回合状态机 (#2350): turnStateOf 是唯一判据, 两端状态条, ctx 渲染, 回执, ctx bridges 与调度都只调它; 两端共读样例 protocol/fixtures/turn-state/cases.json
import type { CtxBridgeRow } from "./ctx";

export type TurnState = "queued" | "delivered" | "working" | "replying" | "done" | "blocked" | "stale" | "offline" | "failed";
export const TURN_STATES: readonly TurnState[] = ["queued", "delivered", "working", "replying", "done", "blocked", "stale", "offline", "failed"];
export const TURN_LABEL: Record<TurnState, string> = {
  queued: "排队中",
  delivered: "收到",
  working: "工作中",
  replying: "回复中",
  done: "已完成",
  blocked: "等人",
  stale: "疑似掉线",
  offline: "掉线",
  failed: "出错",
};
const MINUTE_MS = 60_000;
// 心跳超过它且要据状态做决定时问一次网关
export const TURN_VERIFY_MS = 2 * MINUTE_MS;
// 一次核实的结论管多久, 期间不再问
export const TURN_PROBE_TTL_MS = MINUTE_MS;
// 这么久没有心跳算掉线
export const TURN_OFFLINE_MS = 31 * MINUTE_MS;
// 在忙: 别的 Agent 再 @ 要拦下 (#2350 P4)
export const TURN_BUSY: ReadonlySet<TurnState> = new Set<TurnState>(["queued", "delivered", "working", "replying"]);
// 回合还开着 (没落定也没掉线), 排队的还没开始不算
export const TURN_OPEN: ReadonlySet<TurnState> = new Set<TurnState>(["delivered", "working", "replying", "blocked", "stale"]);

export type TurnRow = Pick<CtxBridgeRow, "state" | "at" | "done" | "reason">;
// 问网关的结论: ok 是问到了, running 是网关说这一回合还在跑
export type TurnProbe = { at: number; ok: boolean; running?: boolean };
// 服务端看到的事实: beat 是最近一次心跳 (网关运行事件, 盯梢或 hxoad 取到在跑, 新段到达), seg 是已到的段数, ask 是 Agent 明确声明等人的时间 (ctx ask, 需要我卡)
// unsure (#2403): 盯梢最近一次问网关忙闲问不清 (三态 unknown) 的时间, 问清了 (working / idle) 或接上新回复就清掉; 不改九态, 只给状态条写 "确认中"
export type TurnFacts = { beat?: number; seg?: number; ask?: number; probe?: TurnProbe; unsure?: number };
// verify: 心跳超过 TURN_VERIFY_MS 又没有新鲜的核实, 要据状态做决定的调用方先问一次网关再调
export type TurnView = { state: TurnState; beat: number; start: number; seg?: number; reason?: string; verify?: true };

/** 回合状态的唯一判据: 只看服务端记下的转发记录与事实, Agent 文字怎么写都不算。 */
export function turnStateOf(row: TurnRow, facts: TurnFacts, now: number): TurnView {
  const p = facts.probe;
  const beat = Math.max(row.at, row.done, facts.beat ?? 0, p?.ok && p.running ? p.at : 0);
  const base = { beat, start: row.at, ...(facts.seg ? { seg: facts.seg } : {}) };
  const at = (state: TurnState, more: Partial<TurnView> = {}): TurnView => ({ state, ...base, ...more });
  if (row.state === "failed") return at("failed", row.reason ? { reason: row.reason } : {});
  if (facts.ask !== undefined && facts.ask >= row.at) return at("blocked");
  if (row.state === "replied") return at("done");
  if (row.state === "queued") return at("queued");
  if (now - beat >= TURN_OFFLINE_MS) return at("offline");
  const fresh = p && now - p.at < TURN_PROBE_TTL_MS && p.at >= row.at ? p : undefined;
  if (fresh && !fresh.ok) return at("stale");
  if (fresh?.running === false) return at("done");
  const state: TurnState = row.state === "watching" ? "replying" : beat > row.at ? "working" : "delivered";
  return at(state, !fresh && now - beat > TURN_VERIFY_MS ? { verify: true } : {});
}

export const turnBusy = (s: TurnState): boolean => TURN_BUSY.has(s);

// 问网关会话忙闲 (#2403): working, idle, unknown 三态, 加上 none (网关明确不报状态)
// unknown 是问不清: 请求出错, 超时, 缺会话 scope; 或网关给别的会话报了状态, 列表里却瞬时缺这一项或这一项没给状态
// none 是问到了但这个网关不报忙闲 (Loai: /projects 整表没有 status 字段, 或会话是 loai_* 一类不进列表的别名): 回到 #2407 之前按安静落定, 不等兜底
export type GatewayRun = "working" | "idle" | "unknown" | "none";
// unknown 一直问不清时的兜底 (#2403): 与掉线同一时限, 过了它卡上本来也会显示掉线, 这时才按安静落定
export const TURN_UNSURE_CAP_MS = TURN_OFFLINE_MS;
// 问不清忙闲退避重查时两端状态条的字 (#2403): 回合还开着, 不写成已完成也不写成掉线
export const TURN_UNSURE_LABEL = "确认中";
// 不进会话列表的会话别名前缀 (Loai 网关的 loai_* 会话): 列表里本来就没有它, 不算瞬时缺项
const ALIAS_PREFIXES = ["loai_"] as const;

/** 网关会话列表里这一会话的忙闲; list 为 null 是没问到。上游以后给了 status, 自动走 working / idle。 */
export function gatewayRunOf(list: readonly { id: string; status?: string }[] | null, projectId: string | undefined): GatewayRun {
  if (!list || !projectId) return "unknown";
  const p = list.find((x) => x.id === projectId);
  if (p?.status) return p.status === "working" ? "working" : "idle";
  // 网关报状态 (有任一会话带 status) 时缺这一项或缺 key 是瞬时问不清; 整表都不报, 或是不进列表的别名, 是不报状态的网关
  if (!p && ALIAS_PREFIXES.some((x) => projectId.startsWith(x))) return "none";
  return list.some((x) => !!x.status) ? "unknown" : "none";
}

/** 折成一次核实的结论: 问不到算没问到 (疑似掉线), 问到但不知忙闲 (unknown, none) 只记问到 (不说停了, 回合由盯梢落定)。 */
export const gatewayProbe = (list: unknown[] | null, run: GatewayRun, at: number): TurnProbe => (list ? { at, ok: true, ...(run === "working" || run === "idle" ? { running: run === "working" } : {}) } : { at, ok: false });
export const turnOpen = (s: TurnState): boolean => TURN_OPEN.has(s);
