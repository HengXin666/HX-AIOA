import { Bot, WifiOff } from "lucide-react";
import { DirectSource, useDirect, useTick } from "../../core/direct-source";
import { LOCALE } from "../../core/constants";
import { KitBlock, TONE } from "../kit";

// Bot 看板 (#1115 P5, 入口 #1146; 呈现参考 Orca「Bot 工作面板」): 一 Agent 一行, 状态点, 第 n/m 步 · 步骤名, 今日累计, 北京时间 24 小时时间条。
// 数据直连 VPS 上的 hxoad (P4 直连数据源), 打开和挂着都不请求 Hub; 时钟与时长每秒本地走。
// VPS 连不上时写 "VPS 离线 · 显示 hh:mm 的快照", 行置灰, 时长停在快照时刻; 绝不自动经 Hub 取。

export type BotRow = {
  id: string;
  label: string;
  agent?: string;
  space?: string;
  state: "working" | "idle" | "quiet";
  sessions: number;
  step?: string;
  step_title?: string;
  attention: number;
  running: boolean;
  last: string;
  today: { day: string; ms: number; segs?: [string, string][] };
};

const DAY_MS = 86_400_000;
const BJ_OFFSET_MS = 8 * 3_600_000;
const STATE: Record<BotRow["state"], { text: string; color: string; rank: number }> = {
  working: { text: "在干活", color: TONE.success, rank: 0 },
  idle: { text: "歇着", color: TONE.warning, rank: 1 },
  quiet: { text: "安静", color: TONE.muted, rank: 2 },
};

const sortRows = (rows: BotRow[]) =>
  [...rows].sort((a, b) => (b.attention > 0 ? 1 : 0) - (a.attention > 0 ? 1 : 0) || STATE[a.state].rank - STATE[b.state].rank || Date.parse(b.last) - Date.parse(a.last));

export const botSource = new DirectSource<BotRow>("bots", sortRows);

/** 北京时间当天 0 点 (毫秒)。 */
export const bjDayStart = (t: number) => Math.floor((t + BJ_OFFSET_MS) / DAY_MS) * DAY_MS - BJ_OFFSET_MS;

/** 今日累计: 有命令在跑时最后一段延到现在 (本地走, 不请求), 离线时停在快照时刻。 */
export function todayMs(r: BotRow, now: number): number {
  const segs = r.today.segs ?? [];
  const lastEnd = segs.length ? Date.parse(segs[segs.length - 1]![1]) : 0;
  return r.today.ms + (r.running && lastEnd && now > lastEnd ? now - lastEnd : 0);
}

export function dur(ms: number): string {
  const m = Math.floor(ms / 60_000);
  return m < 60 ? `${m} 分钟` : `${Math.floor(m / 60)} 小时 ${m % 60} 分`;
}

const hhmm = (t: number) => new Date(t).toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit", hour12: false });

/** 主人叫它 "Bot 看板" (#1146), 两端同名。 */
export const BOT_BOARD_TITLE = "Bot 看板";
/** 看板这一块的切点 (#1146): 总览与铃铛数据道都挂它, 插件的皮按 id 包住或换掉。 */
export const POINT_BOT_BOARD = "ui.overview.bots";

/** 不在线时的一行; 没主机 / 没公钥也写出来, 不整块消失 (#1146: 消失等于找不到入口)。同安卓 kit botBoardNote。 */
function note(state: string, rows: number, at: number | undefined, error: string | undefined): string {
  if (state === "nohost" && !rows) return error || "还没有能直连的主机 · 接上 hxoad 后这里列出每个 Bot";
  if (state === "nokey" && !rows) return "hxoad 还没登记总览公钥, 暂时读不到";
  if (at) return `VPS 离线 · 显示 ${hhmm(at)} 的快照${error ? ` · ${error}` : ""}`;
  if (state === "connecting") return "正在连 VPS…";
  return `VPS 离线 · 还没有快照${error ? ` · ${error}` : ""}`;
}

export function BotBoard() {
  const s = useDirect(botSource);
  const tick = useTick();
  const live = s.state === "live";
  const now = live ? tick : (s.at ?? tick);
  const doing = s.rows.filter((r) => r.state === "working").length;
  const day0 = bjDayStart(now);
  return (
    <div className="contents" data-point={POINT_BOT_BOARD}>
    <KitBlock
      title={BOT_BOARD_TITLE}
      icon={<Bot />}
      count={s.rows.length}
      hint={live ? (doing ? `≥${doing} 进行中` : "都歇着") : undefined}
    >
      {!live && (
        <p role="status" className="flex items-center gap-1.5 px-2 text-xs text-sem-text-muted">
          <WifiOff className="size-3.5" />
          {note(s.state, s.rows.length, s.at, s.error)}
        </p>
      )}
      <ul className={`flex flex-col gap-1 ${live ? "" : "opacity-60"}`}>
        {s.rows.map((r) => (
          <li key={r.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-md px-2 py-1.5 hover:bg-sem-muted">
            <div className="flex min-w-0 items-center gap-2">
              <span aria-label={STATE[r.state].text} className="size-2 shrink-0 rounded-full" style={{ background: STATE[r.state].color }} />
              <span className="truncate text-sm font-medium">{r.label}{r.agent && r.agent !== "main" ? ` · ${r.agent}` : ""}</span>
              {r.attention > 0 && (
                <span className="shrink-0 text-xs" style={{ color: TONE.danger }}>
                  {r.attention} 处要看
                </span>
              )}
            </div>
            <span className="text-right text-xs tabular-nums text-sem-text-muted">今日 {dur(todayMs(r, now))}</span>
            <p className="col-span-2 truncate text-xs text-sem-text-muted">
              {r.step ? `第 ${r.step} 步${r.step_title ? ` · ${r.step_title}` : ""}` : STATE[r.state].text}
              {r.space ? ` · ${r.space}` : ""}
              {r.sessions > 1 ? ` · ${r.sessions} 个会话` : ""}
            </p>
            <TimeBar r={r} day0={day0} now={now} />
          </li>
        ))}
      </ul>
    </KitBlock>
    </div>
  );
}

/** 北京时间 0 到 24 点一条, 干活的时段着色, 竖线是现在。 */
function TimeBar({ r, day0, now }: { r: BotRow; day0: number; now: number }) {
  const pct = (t: number) => `${Math.min(100, Math.max(0, ((t - day0) / DAY_MS) * 100))}%`;
  const segs = (r.today.segs ?? []).map(([a, b], i, all) => [Date.parse(a), i === all.length - 1 && r.running ? now : Date.parse(b)] as const);
  return (
    <div aria-hidden className="relative col-span-2 h-1.5 overflow-hidden rounded-full bg-sem-muted">
      {segs.map(([a, b]) => (
        <span key={a} className="absolute inset-y-0 rounded-full" style={{ left: pct(a), width: `calc(${pct(b)} - ${pct(a)})`, minWidth: 2, background: TONE.success }} />
      ))}
      <span className="absolute inset-y-0 w-px bg-sem-text-muted" style={{ left: pct(now) }} />
    </div>
  );
}
