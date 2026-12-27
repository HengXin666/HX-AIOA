import type { BotRow } from "./BotBoard";

// Agent 看板「一览」(#2215, 议题 #31165): 一眼看清谁在干, 干到哪, 卡在哪。纯函数, 不碰 DOM; 口径见 #2215 的成品图例。
// 状态四种, 颜色与文字双写: 卡住 (要人处理, 非我) > 等你确认 (要我本人拍板) > 在干 > 空转 (步骤没收尾却没动静);
// 没计划也没要我的会话 (只接入, 读文件, 巡检, 调度) 不占行, 收进一行 "已收起"。

export type Lane = "stuck" | "wait" | "work" | "idle";
export const LANES: Lane[] = ["stuck", "wait", "work", "idle"];

/** 空转: 当前步骤还没收尾, 但这么久没操作 */
export const IDLE_AFTER_MS = 25 * 60_000;
/** 空转只看近几小时, 更早的算歇了 */
export const IDLE_WITHIN_MS = 6 * 3_600_000;
/** 顶栏 "离目标还差几路" 的目标 (议题 #31165: 20+ 路并发) */
export const PATHS_TARGET = 20;

/** 卡点原话里出现这些, 算等我本人 (主人) 拍板, 不算别人能解的卡 */
const NEEDS_ME = /主人选|主人确认|主人点头|你确认|等确认|待确认|许可|点头|定版|选项|选 ?[①②③ABC]|拍板/i;

/** 分支名里的 issue 号: hxoa/agent-xxx-i2215, hxoa/bgm-93a77888-i2204-backfill */
export function issueOf(r: Pick<BotRow, "branch" | "issue">): string | undefined {
  if (r.issue) return r.issue.startsWith("#") ? r.issue : `#${r.issue}`;
  const m = /-i(\d+)(?:-|$)/.exec(r.branch ?? "");
  return m ? `#${m[1]}` : undefined;
}

/** "2/5" 是做完 2 步共 5 步: 正在第 3 步; 全做完时停在最后一步 */
export function stepOf(r: Pick<BotRow, "step">): { at: number; of: number } | undefined {
  const m = /^(\d+)\/(\d+)$/.exec(r.step ?? "");
  if (!m) return undefined;
  const done = Number(m[1]);
  const of = Number(m[2]);
  if (!of) return undefined;
  return { at: Math.min(done + 1, of), of };
}

const finished = (r: BotRow) => {
  const m = /^(\d+)\/(\d+)$/.exec(r.step ?? "");
  return !!m && Number(m[1]) >= Number(m[2]);
};

/** 这一行落在哪一组; undefined = 收起 (没计划, 没卡点, 没要我) */
export function laneOf(r: BotRow, now: number): Lane | undefined {
  if (r.blocked) return NEEDS_ME.test(r.blocked) ? "wait" : "stuck";
  if (r.attention > 0) return "wait";
  if (!r.step) return undefined;
  const quiet = now - Date.parse(r.last);
  if (quiet < IDLE_AFTER_MS && (r.state === "working" || r.running)) return "work";
  if (!finished(r) && quiet < IDLE_WITHIN_MS) return quiet < IDLE_AFTER_MS ? "work" : "idle";
  return undefined;
}

export type Listed = { row: BotRow; lane: Lane };
export type Tally = { work: number; paths: number; wait: number; stuck: number; idle: number; folded: number; short: number };

/** 分组排序: 卡住 > 等你确认 > 在干 > 空转, 组内卡得越久 / 越久没动的越前 */
export function listRows(rows: BotRow[], now: number): { listed: Listed[]; folded: BotRow[] } {
  const listed: Listed[] = [];
  const folded: BotRow[] = [];
  for (const row of rows) {
    const lane = laneOf(row, now);
    if (lane) listed.push({ row, lane });
    else folded.push(row);
  }
  const since = (r: BotRow) => Date.parse(r.step_since ?? r.last);
  listed.sort((a, b) => LANES.indexOf(a.lane) - LANES.indexOf(b.lane) || (a.lane === "work" ? since(b.row) - since(a.row) : since(a.row) - since(b.row)));
  return { listed, folded };
}

/** 顶栏四块数字; waitCount 是等我确认轨上的件数 (含不挂在某个 Agent 上的 "需要我") */
export function tally(listed: Listed[], folded: number, waitCount: number): Tally {
  const work = listed.filter((x) => x.lane === "work");
  const paths = work.reduce((n, x) => n + Math.max(1, x.row.sessions), 0);
  return {
    work: work.length,
    paths,
    wait: Math.max(waitCount, listed.filter((x) => x.lane === "wait").length),
    stuck: listed.filter((x) => x.lane === "stuck").length,
    idle: listed.filter((x) => x.lane === "idle").length,
    folded,
    short: Math.max(0, PATHS_TARGET - paths),
  };
}

/** 近 3 小时活动格: 每格 5 分钟, 有操作 (时段与格子重叠) 就点亮; 最后一格是现在 */
export const CELL_MS = 5 * 60_000;
export const CELLS = 36;
export function cellsOf(parts: { a: number; b: number }[], now: number): boolean[] {
  const end = Math.ceil(now / CELL_MS) * CELL_MS;
  const from = end - (CELLS + 1) * CELL_MS;
  return Array.from({ length: CELLS + 1 }, (_, i) => {
    const a = from + i * CELL_MS;
    const b = a + CELL_MS;
    return parts.some((p) => p.a < b && p.b >= a);
  });
}

/** 时长短写: 4m, 1h15m, 3h */
export function ago(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60_000));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h}h${m % 60}m` : `${h}h`;
}
