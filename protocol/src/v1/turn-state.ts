// 桥接回合状态机 (#2350): turnStateOf 是唯一判据, 两端状态条, ctx 渲染, 回执, ctx bridges 与调度都只调它; 两端共读样例 protocol/fixtures/turn-state/cases.json
import type { CtxBridgeRow } from "./ctx";
import type { CloudAgentProject, CloudAgentWorkspace } from "./plugin-cloud-agent";

export type TurnState = "queued" | "delivered" | "working" | "replying" | "done" | "blocked" | "stale" | "offline" | "failed";
export const TURN_STATES: readonly TurnState[] = ["queued", "delivered", "working", "replying", "done", "blocked", "stale", "offline", "failed"];
export const TURN_LABEL: Record<TurnState, string> = {
  queued: "排队中",
  delivered: "收到",
  working: "工作中",
  replying: "回复中",
  // 停下 ≠ 完成 (#2422): 回合落定只说明它不再说话, 活干完没有看看板 / 议题
  done: "已停下",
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

// 问网关会话忙闲 (#2403): working, idle, unknown 三态, 加上 none (网关不报这一会话的状态)
// unknown 是问不清: 请求出错, 超时, 缺会话 scope; 或报状态的网关 (Hark) 给别的会话报了状态, 列表里却瞬时缺这一项或这一项没给状态
// none 是问到了但不知道这一会话忙闲, 也不会再知道: 整表没有 status, 会话是 loai_* 一类不进列表的别名, 或 Loai 网关的会话在列表里但没带 status
// Loai 按会话报 (BotArk v1.13.30, botark#114): 本进程在途发送 working, 收齐回复 idle, 发送失败或不是本进程发起的 (如 VPS 重启前的老会话) 不带 status; 混合列表里别的会话有 status 不说明这一项是瞬时缺
export type GatewayRun = "working" | "idle" | "unknown" | "none";
// unknown 一直问不清时的兜底 (#2403): 与掉线同一时限, 过了它卡上本来也会显示掉线, 这时才按安静落定
export const TURN_UNSURE_CAP_MS = TURN_OFFLINE_MS;
// 问不清忙闲退避重查时两端状态条的字 (#2403): 回合还开着, 不写成已完成也不写成掉线
export const TURN_UNSURE_LABEL = "确认中";
// 不进会话列表的会话别名前缀 (Loai 网关的 loai_* 会话): 列表里本来就没有它, 不算瞬时缺项
const ALIAS_PREFIXES = ["loai_"] as const;
/** 会话是不进会话列表的别名 (loai_*): 网关重启后它指向的真实会话就丢了 (BotArk 只在进程内记映射), 历史取不到, 列表里也没有。 */
export const gatewayAlias = (projectId: string | undefined): boolean => !!projectId && ALIAS_PREFIXES.some((x) => projectId.startsWith(x));
// Loai 网关账号的平台 (BotArk platformId, platformOf 已转小写): 按会话报状态, 缺 status 是不知道而不是瞬时缺
export const LOAI_PLATFORM = "meta-mmai";
export const isLoaiPlatform = (p: string | undefined): boolean => p === LOAI_PLATFORM;
// 列表一项: aliasOf 是 loai_new_* 别名那一行指向的真实会话 (BotArk v1.13.30, 还没建出时没有)
export type GatewayRunRow = { id: string; status?: string; aliasOf?: string };

/**
 * 网关会话列表里这一会话的忙闲; list 为 null 是没问到。上游以后给了 status, 自动走 working / idle。
 * loai: 调用方知道这一会话在 Loai 网关上 (账号平台是 LOAI_PLATFORM); loai_* 会话不用给也认得。
 * 别名经 aliasOf 映射: 问别名时别名行没带状态就看真实会话, 问真实会话时它没带状态就看指向它的别名行。
 */
export function gatewayRunOf(list: readonly GatewayRunRow[] | null, projectId: string | undefined, loai = false): GatewayRun {
  if (!list || !projectId) return "unknown";
  const alias = gatewayAlias(projectId);
  const row = list.find((x) => x.id === projectId);
  const p = row?.status ? row : (row?.aliasOf && list.find((x) => x.id === row.aliasOf && !!x.status)) || list.find((x) => x.aliasOf === projectId && !!x.status) || row;
  if (p?.status) return p.status === "working" ? "working" : "idle";
  // 不进列表的别名; Loai 网关的会话在列表里但没状态 (本进程没在发, 或发送失败): 不报状态, 不等兜底
  if (!p && alias) return "none";
  if (p && (loai || alias)) return "none";
  // 报状态的网关 (有任一会话带 status) 缺这一项或缺 key 是瞬时问不清; 整表都不报是不报状态的网关
  return list.some((x) => !!x.status) ? "unknown" : "none";
}

// 账号平台 (网关|账号 -> 平台, #2403): 账号的平台不变, 进程内记住; 只在混合列表问不清时查一次 /workspace
const platforms = new Map<string, string>();
// 问网关要的两样: 会话列表, 工作区 (账号平台); 服务端 CloudAgentService 与测试替身同形
export type GatewayRunSrc = { projects?: (gateway: string, accountId: string) => Promise<CloudAgentProject[]>; workspace?: (gateway: string) => Promise<Pick<CloudAgentWorkspace, "accounts">> };
/**
 * 网关说这一会话忙闲 (#2403, 盯梢与催促核实共用): 先按 /projects 判; 问不清 (unknown) 时看账号平台,
 * Loai 网关按会话报状态 (BotArk v1.13.30), 会话在列表里没 status 是 none, 不当成报状态网关的瞬时缺项。list 一并返回给记探活的调用方。
 */
export async function gatewayRunAt(svc: GatewayRunSrc, gateway: string, accountId?: string, projectId?: string): Promise<{ list: CloudAgentProject[] | null; run: GatewayRun }> {
  if (!svc.projects || !accountId || !projectId) return { list: null, run: "unknown" };
  const list = await svc.projects(gateway, accountId).catch(() => null);
  const run = gatewayRunOf(list, projectId);
  if (run !== "unknown" || !list || !svc.workspace) return { list, run };
  const k = `${gateway}|${accountId}`;
  let p = platforms.get(k);
  if (p === undefined) {
    const acc = await svc.workspace(gateway).then((ws) => ws.accounts.find((a) => a.id === accountId), () => undefined);
    if (acc) platforms.set(k, (p = acc.platform ?? ""));
  }
  return { list, run: isLoaiPlatform(p) ? gatewayRunOf(list, projectId, true) : run };
}

/** 折成一次核实的结论: 问不到算没问到 (疑似掉线), 问到但不知忙闲 (unknown, none) 只记问到 (不说停了, 回合由盯梢落定)。 */
export const gatewayProbe = (list: unknown[] | null, run: GatewayRun, at: number): TurnProbe => (list ? { at, ok: true, ...(run === "working" || run === "idle" ? { running: run === "working" } : {}) } : { at, ok: false });
export const turnOpen = (s: TurnState): boolean => TURN_OPEN.has(s);
