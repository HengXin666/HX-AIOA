import { FEED_TREND_DAYS, FEED_TREND_RANGES, feedPct, feedSeriesDays, feedSeriesRange, feedSeriesStats, feedSeriesTimes, feedValueText, type FeedSeries, type FeedTrendRange } from "@hx-aioa/protocol";
import { Tabs, TabsList, TabsTrigger } from "@hx/ui/ui/tabs";
import { useState } from "react";
import { EXTERNAL } from "../../../core/constants";
import { textOf, type Message } from "../../../core/chats";
import { clock, monthDay, type FeedEntry } from "../../../core/feed-items";
import { feedOpen } from "../../../core/feed-open";
import { StaticNodes } from "../../pview/PluginView";
import { KitCombo, type KitComboRef } from "../../kit/chart";
import { feedCoverKind } from "./FeedCard";

// 短讯详情的几块 (#874 #853, 切点 ui.feed.detail): 视觉主体 (图, 或带坐标与区间切换的走势), 正文一层看全, 群里聊这条; 阅读层 FeedReader 把它们排成一列
// "群里聊这条": 本群引用这条发的消息; 输入框发出的消息引用这一批推送, 正文第一行带上这条的标题, 聊天视图里看得出在聊哪条
const DAY_MS = 86_400_000;
const QUOTE = "> ";
const CHART_H = 280;
const LOW = "最低";
const HIGH = "最高";
const VALUE = "数值";

/** 参考线: 最低 / 最高 (或推送写的目标价一类), 名字后面带价格, 同安卓 SeriesBlock 的 ChartRef。 */
function refsOf(s: FeedSeries): KitComboRef[] {
  const ref = (r: { value: number; label?: string } | undefined, name: string, color: string): KitComboRef[] => (r ? [{ value: r.value, label: `${r.label ?? name} ${feedValueText(s, r.value)}`, color }] : []);
  return [...ref(s.low, LOW, "var(--sem-success)"), ...ref(s.high, HIGH, "var(--sem-danger)")];
}

/** 走势横轴标签: 跨两天以上写月-日, 否则写时:分; 没有时刻写序号。 */
function stamps(s: FeedSeries): string[] {
  const t = feedSeriesTimes(s);
  if (!t) return s.values.map((_, i) => String(i + 1));
  const byDay = t.at(-1)! - t[0]! >= 2 * DAY_MS;
  return t.map((ms) => (byDay ? monthDay(new Date(ms)) : clock(new Date(ms))));
}

/** 聊这条的消息: 引用了这一批推送, 且 (一批不止一条时) 第一行是这条的标题。 */
export const quoteLine = (e: Pick<FeedEntry, "title">) => `${QUOTE}${e.title}`;
export function talkOf(e: FeedEntry, msgs: Message[], single: boolean): Message[] {
  return msgs.filter((m) => m.reply?.seq === e.seq && !m.deleted && (single || textOf(m).startsWith(quoteLine(e))));
}

/** 默认看近半年; 走势不到一个月时不给区间切换 (全看)。 */
const RANGE_MIN_DAYS = 31;

export function Visual({ e }: { e: FeedEntry }) {
  const [range, setRange] = useState<FeedTrendRange>(String(FEED_TREND_DAYS) as FeedTrendRange);
  const [broken, setBroken] = useState(false);
  const kind = feedCoverKind(e, broken);
  if (kind === "image") return <img src={e.cover!.url} alt="" referrerPolicy="no-referrer" onError={() => setBroken(true)} className="max-h-[360px] w-full rounded-lg object-cover" />;
  if (kind === "text") return null;
  const full = e.series!;
  const span = feedSeriesDays(full);
  const ranged = span >= RANGE_MIN_DAYS;
  const s = ranged ? feedSeriesRange(full, FEED_TREND_RANGES.find((r) => r.id === range)!.days) : full;
  const st = feedSeriesStats(s);
  const xs = stamps(s);
  return (
    <div className="flex min-w-0 flex-col gap-1" data-feed-trend={span}>
      <div className="flex items-end gap-3">
        <div className="flex min-w-0 flex-col">
          <div className="text-xs text-muted-foreground">{[full.label, e.site].filter(Boolean).join(" · ")}</div>
          <div className="text-4xl font-semibold tracking-tight tabular-nums">{feedValueText(s, st.last)}</div>
        </div>
        {ranged && (
          <Tabs value={range} onValueChange={(v) => setRange(v as FeedTrendRange)} className="ml-auto">
            <TabsList>
              {FEED_TREND_RANGES.map((r) => (
                <TabsTrigger key={r.id} value={r.id}>
                  {r.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        )}
      </div>
      <div className="text-sm text-muted-foreground tabular-nums">
        {LOW} {feedValueText(s, st.min)} · {HIGH} {feedValueText(s, st.max)} · 比起点 {feedPct(st.change)}
        {!ranged && span > 0 && ` · 近 ${span} 天`}
      </div>
      <div className="mt-3">
        {/* 悬浮读数写 日期 + 带币种的价格 (#1202, 同安卓 LineChart 的按住读数): HX-UI AreaTrend 的提示框不吃 valueFormatter, 价格是裸数字; 改用 kit KitCombo (对齐安卓 ComboChart 的 tipLabel / tipValue) 画单条价格线 */}
        <KitCombo
          data={s.values.map((v, i) => ({ t: xs[i]!, v }))}
          bars={[]}
          lines={[{ key: "v", label: s.label ?? VALUE }]}
          refs={refsOf(s)}
          dots={[{ at: s.values.length - 1, value: st.last, label: feedValueText(s, st.last) }]}
          domain="data"
          xFormatter={(edge) => xs[Math.min(edge, xs.length - 1)] ?? ""}
          lineFormatter={(v) => feedValueText(s, v)}
          tipLabel={(row) => String(row.t)}
          tipValue={(_, v) => feedValueText(s, v)}
          legend={false}
          height={CHART_H}
        />
      </div>
    </div>
  );
}

export function Body({ e }: { e: FeedEntry }) {
  const links = e.links.filter((l) => l.url !== e.url);
  return (
    <div className="flex flex-col gap-3 text-[15px] leading-7">
      {e.summary && <p className="break-words whitespace-pre-wrap text-foreground/90">{e.summary}</p>}
      {e.todo && (
        <p>
          <span className="text-muted-foreground">要做 </span>
          {e.todo}
          {e.until && <span className="text-muted-foreground"> · 截止 {e.until}</span>}
        </p>
      )}
      {!e.todo && e.until && <p className="text-muted-foreground">截止 {e.until}</p>}
      {e.verdict && (
        <p>
          <span className="text-muted-foreground">建议 </span>
          {e.verdict.text}
          {e.verdict.note && <span className="text-muted-foreground">, {e.verdict.note}</span>}
        </p>
      )}
      {e.quote && (
        <p className="text-foreground/90">
          「{e.quote.text}」
          {e.quote.where && <span className="text-sm text-muted-foreground"> {e.quote.where}</span>}
        </p>
      )}
      {e.why && <p className="text-sm text-muted-foreground">{e.why}</p>}
      {e.detail && <StaticNodes nodes={e.detail} onOpen={(t) => feedOpen({ key: e.key, ...t })} />}
      {links.length > 0 && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {links.map((l) => (
            <a key={l.url} href={l.url} {...EXTERNAL} className="text-brand hover:underline">
              {l.label}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

export function Talk({ msgs }: { msgs: Message[] }) {
  if (!msgs.length) return <p className="text-sm text-muted-foreground">还没有人聊这条</p>;
  return (
    <ul className="flex flex-col gap-2">
      {msgs.map((m) => {
        const text = textOf(m).split("\n").filter((l) => !l.startsWith(QUOTE)).join("\n");
        return (
          <li key={m.id} className="text-sm">
            <span className="text-muted-foreground">{m.source.name} · {clock(new Date(m.ts))}</span>
            <p className="break-words whitespace-pre-wrap">{text}</p>
          </li>
        );
      })}
    </ul>
  );
}
