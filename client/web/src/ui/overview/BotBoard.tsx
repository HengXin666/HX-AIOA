import { ChartGantt, WifiOff } from "lucide-react";
import { useMemo, useState } from "react";
import { useAttention } from "../../app/hooks";
import { link } from "../../app/router";
import { groupOf } from "../../core/chats";
import { DirectSource, useDirect, useTick } from "../../core/direct-source";
import { LOCALE } from "../../core/constants";
import { KitBlock, KitSegment, TONE } from "../kit";
import { BotChart } from "./BotChart";
import { BotList } from "./BotList";
import type { WaitItem } from "./BotWait";
import { rowOf } from "./items";
import { byPerson } from "./bot-who";

// Agent 看板 (#1667 由 "Bot 看板" 改名; #1115 P5, 入口 #1146, 对齐原作 #17938; 呈现照 Orca「Bot 工作面板」): 一 Agent 一条紧凑轨道, 相邻时段连成可点的块, 拖动读值, 范围与缩放可调 (BotChart)。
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
  /** hxoad 已给: 分支 (带 -i<issue>), 当前在干的操作 */
  branch?: string;
  current?: { op: string; target: string; since: string };
  /** 一览 (#2215) 用; hxoad 还没给时不写, 界面按分支与步骤推: issue 号与标题, 本步开始时刻, step blocked 的原话, PR 与 CI */
  issue?: string;
  issue_title?: string;
  step_since?: string;
  blocked?: string;
  pr?: { n: number; ci: "ok" | "red" | "run" | "merged" | "conflict"; text?: string; url?: string };
  attention: number;
  running: boolean;
  last: string;
  today: { day: string; ms: number; segs?: [string, string][] };
  /** 近 30 天, 新的在前; 带 segs 的那几天 (#17938 起 hxoad 给昨天) 用来画跨 0 点的近 3h / 近 6h。 */
  days?: { day: string; ms: number; segs?: [string, string][] }[];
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

/** 两端同名; #2426 起叫 "任务看板" (议题与子项的看板视图, 原 Agent 看板与看板行并到这里), 全站 "看板" 只指它。 */
export const BOT_BOARD_TITLE = "任务看板";
/** 看板入口与块的图标 (#1667): 时间轴, 不用机器人。 */
export const BoardIcon = ChartGantt;
/** 看板这一块的切点 (#1146): 总览与铃铛数据道都挂它, 插件的皮按 id 包住或换掉。 */
export const POINT_BOT_BOARD = "ui.overview.bots";

/** 不在线时的一行; 没主机 / 没公钥也写出来, 不整块消失 (#1146: 消失等于找不到入口)。同安卓 kit botBoardNote。 */
function note(state: string, rows: number, at: number | undefined, error: string | undefined): string {
  if (state === "nohost" && !rows) return error || "还没有能直连的主机 · 接上 hxoad 后这里列出每个 Agent";
  if (state === "nokey" && !rows) return "hxoad 还没登记总览公钥, 暂时读不到";
  if (at) return `VPS 离线 · 显示 ${hhmm(at)} 的快照${error ? ` · ${error}` : ""}`;
  if (state === "connecting") return "正在连 VPS…";
  return `VPS 离线 · 还没有快照${error ? ` · ${error}` : ""}`;
}

const IGNORE_KEY = "aioa.botboard.waitIgnored";
/** 一览 / 时间轴 (#2215): 默认一览, 选了存本机 */
const VIEW_KEY = "aioa.botboard.view";
type View = "list" | "chart";
const VIEWS: { value: View; label: string }[] = [
  { value: "list", label: "一览" },
  { value: "chart", label: "时间轴" },
];
export function useBoardView(): [View, (v: View) => void] {
  const [view, setView] = useState<View>(() => (localStorage.getItem(VIEW_KEY) === "chart" ? "chart" : "list"));
  return [view, (v) => (setView(v), localStorage.setItem(VIEW_KEY, v))];
}
/** 右上角切换 (#2215) */
export const ViewSwitch = ({ view, onChange }: { view: View; onChange: (v: View) => void }) => <KitSegment label="任务看板视图" options={VIEWS} value={view} onChange={onChange} />;
const readIgnored = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(IGNORE_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};

/** 等我确认轨 (#2181): 等我确认的任务从建立起算, 需要我的事件从发出起算; 忽略的只在本机藏起来, 不动 "需要我" 卡。 */
function useWaitLane() {
  const att = useAttention();
  const [ignored, setIgnored] = useState(readIgnored);
  const save = (v: string[]) => {
    setIgnored(v);
    localStorage.setItem(IGNORE_KEY, JSON.stringify(v));
  };
  const all: WaitItem[] = useMemo(
    () => [
      ...att.waiting.map((t) => ({ id: `t:${t.id}`, title: t.prompt?.question || t.title, from: t.created, href: t.channel ? link("chat", t.channel) : link("agent") })),
      ...att.items.map((it) => {
        const g = groupOf(it.ev);
        return { id: `e:${it.ids[0] ?? it.ev.seq}`, title: rowOf(it).title, from: it.ev.ts, href: g ? link("chat", g) : undefined };
      }),
    ],
    [att.waiting, att.items],
  );
  const live = new Set(all.map((w) => w.id));
  const hidden = ignored.filter((id) => live.has(id));
  return {
    items: all.filter((w) => !hidden.includes(w.id)),
    ignored: hidden.length,
    onIgnore: (id: string) => save([...hidden, id]),
    onRestore: () => save([]),
  };
}

export function BotBoard() {
  const s = useDirect(botSource);
  const tick = useTick();
  const live = s.state === "live";
  const now = live ? tick : (s.at ?? tick);
  // 行名换真名, 同一人一行 (#1667)
  const rows = useMemo(() => sortRows(byPerson(s.rows, s.who)), [s.rows, s.who]);
  const doing = rows.filter((r) => r.state === "working");
  // 顶栏汇总 (#2181 照 v1.5.6): 忙着几个, 一共同时跑几路
  const paths = doing.reduce((n, r) => n + Math.max(1, r.sessions), 0);
  const wait = useWaitLane();
  const [view, setView] = useBoardView();
  return (
    <div className="contents" data-point={POINT_BOT_BOARD}>
      <KitBlock
        title={BOT_BOARD_TITLE}
        icon={<BoardIcon />}
        count={rows.length}
        hint={live ? (doing.length ? `忙着 ${doing.length} 个 · 并发 ${paths} 路 · 北京时间` : "都歇着 · 北京时间") : undefined}
        action={rows.length > 0 ? <ViewSwitch view={view} onChange={setView} /> : undefined}
      >
        {!live && (
          <p role="status" className="flex items-center gap-1.5 px-2 text-xs text-sem-text-muted">
            <WifiOff className="size-3.5" />
            {note(s.state, s.rows.length, s.at, s.error)}
          </p>
        )}
        {rows.length > 0 && (
          <div className={live ? "" : "opacity-60"}>
            {view === "list" ? <BotList rows={rows} now={now} wait={wait} /> : <BotChart rows={rows} now={now} todayOf={(r) => dur(todayMs(r, now))} wait={wait} />}
          </div>
        )}
      </KitBlock>
    </div>
  );
}
