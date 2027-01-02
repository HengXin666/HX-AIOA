import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Card } from "@hx/ui/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@hx/ui/ui/collapsible";
import { Progress } from "@hx/ui/ui/progress";
import { BellRing, CircleCheck, CirclePause, Clock, Eye, ListChecks, SquareTerminal, TriangleAlert } from "lucide-react";
import { useState, type ReactNode } from "react";
import { KitChevron } from "./block";
import { KitFacts, type KitCell } from "./data";
import { KIT_GAP, KIT_TYPE } from "./layout";
import { KitRow, KitRowGroup } from "./rows";
import { KIT_BADGE, KIT_DOT, KIT_TEXT, seriesOf, type KitTone } from "./tone";

// Agent 一眼看全的件 (#612): 卡片, 分组头, 时间线, 文件片, 需要你看, 自上次查看以来; 与安卓 KitAgent.kt 同名同排法
const MUTED = "text-xs text-sem-text-muted";
const ICON = "size-3.5 shrink-0";
const PERCENT = 100;
export const KIT_PEEK = 6;

/** 卡片里的一行: label 前缀, text 正文, note 灰色补充, end 右侧 (时刻或说明)。 */
export type KitLine = { label?: ReactNode; text: ReactNode; note?: ReactNode; tone?: KitTone; end?: ReactNode };

function Line({ icon, l, mono, chip }: { icon: ReactNode; l: KitLine; mono?: boolean; chip?: boolean }) {
  const tone = l.tone && l.tone !== "default" ? KIT_TEXT[l.tone] : "";
  return (
    <div className={`flex min-w-0 items-start gap-2 text-xs ${tone}`}>
      <span aria-hidden className={`mt-0.5 ${ICON} ${tone || "text-sem-text-muted"}`}>
        {icon}
      </span>
      {l.label !== undefined &&
        (chip ? (
          <Badge variant="outline" dot={KIT_BADGE[l.tone && l.tone !== "default" ? l.tone : "muted"]} className="shrink-0">
            {l.label}
          </Badge>
        ) : (
          <span className="shrink-0 text-sem-text-muted">{l.label}</span>
        ))}
      <span className={`min-w-0 flex-1 ${chip ? "line-clamp-2 break-words" : "truncate"} ${mono ? "font-mono" : ""}`} title={typeof l.text === "string" ? l.text : undefined}>
        {l.text}
        {l.note && <span className="text-sem-text-muted"> · {l.note}</span>}
      </span>
      {l.end !== undefined && <span className="shrink-0 tabular-nums text-sem-text-muted">{l.end}</span>}
    </div>
  );
}

/** 检查点在等人 (warning / danger, 如 block): 图标换成暂停, 不是打勾。 */
const waits = (t?: KitTone) => t === "warning" || t === "danger";

/** 计划一行: "第 i+1 步 标题", 右侧 i/n, 下面细进度条; 做完时只写标题。 */
function Plan({ i, n, step }: { i: number; n: number; step: ReactNode }) {
  const done = Math.min(i, n);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex min-w-0 items-center gap-2 text-xs">
        <ListChecks aria-hidden className={`${ICON} text-sem-text-muted`} />
        <span className="min-w-0 flex-1 truncate">
          {done < n && <span className="text-sem-text-muted">第 {done + 1} 步 </span>}
          {step}
        </span>
        <span className="shrink-0 font-mono tabular-nums">
          {done}
          <span className="text-sem-text-muted">/{n}</span>
        </span>
      </div>
      <Progress value={n ? (done / n) * PERCENT : 0} size="sm" tone="success" aria-label={`计划 ${done}/${n}`} />
    </div>
  );
}

/**
 * 一张 Agent 卡: 色条 (给了 series 才画; 插件界面恒给), 卡顶引用 quote (卡是一条回复时被回复的那条), 名字 + 状态词 (live 时圆点呼吸) + 新变化 + 右上动作, 常驻正文 body, 计划, 检查点, 正在做, 最后错误, 小事实, 收起的详情。
 * head (同安卓 KitAgentCard 的 head): 卡头右侧要放的东西多 (时间, 记录键) 时给, 名字独占一行 (至多两行, 不截成省略号), 下一行 状态词 + 右侧 head。
 */
export function KitAgentCard({
  title,
  prefix,
  state,
  fresh,
  series,
  plan,
  ckpt,
  now,
  err,
  facts,
  actions,
  fold,
  body,
  quote,
  head,
  wrapTitle,
  children,
}: {
  title: string;
  prefix?: string;
  state: { label: string; tone: KitTone; live?: boolean };
  fresh?: { text: string; tone?: KitTone };
  series?: number;
  plan?: { i: number; n: number; step: ReactNode };
  ckpt?: KitLine;
  now?: KitLine;
  err?: KitLine;
  facts?: KitCell[];
  actions?: ReactNode;
  fold?: string;
  /** 标题两行内换行再截断 (#25810 议题结单卡); 默认一行截断 */
  wrapTitle?: boolean;
  body?: ReactNode;
  quote?: ReactNode;
  head?: ReactNode;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const badges = (
    <>
      <Badge variant="outline" dot={KIT_BADGE[state.tone]} live={state.live} className="shrink-0">
        {state.label}
      </Badge>
      {fresh && (
        <Badge variant="outline" dot={KIT_BADGE[fresh.tone ?? "primary"]} className="shrink-0">
          {fresh.text}
        </Badge>
      )}
    </>
  );
  return (
    <Card className="relative h-full min-w-0 gap-2.5 overflow-hidden py-3.5 pr-4 pl-5">
      {series !== undefined && <span aria-hidden className="absolute inset-y-0 left-0 w-1" style={{ background: seriesOf(series) }} />}
      {quote}
      {head ? (
        <header className="flex min-w-0 flex-col gap-1.5">
          <h3 className="line-clamp-2 min-w-0 text-sm font-semibold break-words" title={`${prefix ?? ""}${title}`}>
            {prefix && <span className="font-normal text-sem-text-muted">{prefix}</span>}
            {title}
          </h3>
          <div className="flex min-w-0 items-center gap-2">
            {badges}
            <span className="ml-auto flex min-w-0 shrink-0 items-center gap-1">{head}</span>
          </div>
        </header>
      ) : (
        <header className="flex min-w-0 items-center gap-2">
                    <h3 className={!wrapTitle ? "min-w-0 truncate text-sm font-semibold" : "line-clamp-2 min-w-0 text-sm font-semibold break-words"} title={`${prefix ?? ""}${title}`}>
            {prefix && <span className="font-normal text-sem-text-muted">{prefix}</span>}
            {title}
          </h3>
          {badges}
          {actions && <span className="ml-auto flex shrink-0 items-center gap-1">{actions}</span>}
        </header>
      )}
      {body && <div className="flex min-w-0 flex-col gap-2.5">{body}</div>}
      {plan && <Plan {...plan} />}
      {ckpt && <Line icon={waits(ckpt.tone) ? <CirclePause className={ICON} /> : <CircleCheck className={ICON} />} l={ckpt} chip />}
      {now && <Line icon={now.label ? <Clock className={ICON} /> : <SquareTerminal className={ICON} />} l={now} mono />}
      {err && <Line icon={<TriangleAlert className={ICON} />} l={err} mono />}
      {!!facts?.length && <KitFacts items={facts} />}
      {fold && children && (
        <Collapsible open={open} onOpenChange={setOpen} className="border-t border-sem-border pt-1.5">
          <CollapsibleTrigger asChild>
            <Button variant="ghost" size="xs" className="-ml-2 text-sem-text-muted">
              <KitChevron open={open} />
              {fold}
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent className="flex flex-col gap-3 pt-1">{children}</CollapsibleContent>
        </Collapsible>
      )}
    </Card>
  );
}

/** Agent 头像在跑时套一道转动的光环 (#712, 同安卓 kit/Orbit.kt 的 OrbitAvatar): 光的颜色取 KitGlow 同一组令牌, 画法只在 index.css 的 .aioa-orbit; 系统减弱动效时静止。 */
export function KitOrbit({ running, children }: { running: boolean; children: ReactNode }) {
  return (
    <span className="aioa-orbit relative inline-flex shrink-0 rounded-full" data-running={running || undefined}>
      {children}
    </span>
  );
}

/** 卡片网格: 电脑宽度两列; 同一行的卡片等高 (#2625), 卡片撑满格子。 */
export function KitAgentCards({ children }: { children: ReactNode }) {
  return <div className={`grid grid-cols-1 items-stretch ${KIT_GAP.card} xl:grid-cols-2 [&>*]:h-full`}>{children}</div>;
}

/** 分组头: 图标, 组名, 标签, 一条细线, 计数; 下面是这一组的内容, 不套卡片。 */
export function KitGroup({ title, icon, badge, count, children }: { title: string; icon?: ReactNode; badge?: { text: string; tone?: KitTone }; count?: ReactNode; children: ReactNode }) {
  return (
    <section className={`flex min-w-0 flex-col ${KIT_GAP.section}`}>
      <div className="flex min-w-0 items-center gap-2">
        {icon && (
          <span aria-hidden className="grid size-4 shrink-0 place-items-center text-sem-text-muted [&>svg]:size-4">
            {icon}
          </span>
        )}
        <h2 className={`truncate ${KIT_TYPE.group}`}>{title}</h2>
        {badge && (
          <Badge variant="outline" dot={KIT_BADGE[badge.tone ?? "muted"]} className="shrink-0">
            {badge.text}
          </Badge>
        )}
        <span aria-hidden className="h-px flex-1 bg-sem-border" />
        {count !== undefined && <span className={`shrink-0 tabular-nums ${MUTED}`}>{count}</span>}
      </div>
      {children}
    </section>
  );
}

/** 时间线的一条。 */
export type KitRailItem = { id: string; when: ReactNode; text: string; label?: string; tone?: KitTone; note?: ReactNode; fresh?: boolean };

/** 还有 n 条 / 收起: 时间线与文件片共用。 */
function More({ open, rest, onToggle }: { open: boolean; rest: number; onToggle: () => void }) {
  return (
    <Button variant="ghost" size="xs" className="-ml-2 self-start text-sem-text-muted" onClick={onToggle}>
      <KitChevron open={open} />
      {open ? "收起" : `还有 ${rest} 条`}
    </Button>
  );
}

/** 时间线: 一条一行 (时刻, 类别色条, 类别, 内容, 补充), 上次查看后的标 "新"; 默认露前 peek 条。 */
export function KitRail({ items, peek = KIT_PEEK, empty }: { items: KitRailItem[]; peek?: number; empty?: ReactNode }) {
  const [open, setOpen] = useState(false);
  if (!items.length) return <p className={`py-1 ${MUTED}`}>{empty ?? "还没有记录"}</p>;
  const shown = open ? items : items.slice(0, peek);
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <ol className="flex min-w-0 flex-col gap-1">
        {shown.map((x) => (
          <li key={x.id} className="flex min-w-0 items-center gap-2 text-xs">
            <span className="w-16 shrink-0 font-mono tabular-nums text-sem-text-muted">{x.when}</span>
            <span aria-hidden className="h-3 w-[3px] shrink-0 rounded-full" style={{ background: KIT_DOT[x.tone ?? "muted"] }} />
            {x.label && <span className="shrink-0 text-sem-text-muted">{x.label}</span>}
            <span className={`min-w-0 flex-1 truncate font-mono ${x.fresh ? "font-medium" : ""}`} title={x.text}>
              {x.text}
            </span>
            {x.note && <span className="shrink-0 tabular-nums text-sem-text-muted">{x.note}</span>}
            {x.fresh && (
              <Badge variant="outline" dot="info" className="shrink-0">
                新
              </Badge>
            )}
          </li>
        ))}
      </ol>
      {items.length > peek && <More open={open} rest={items.length - peek} onToggle={() => setOpen((o) => !o)} />}
    </div>
  );
}

/** 只读的一排小片: path 时目录灰, 文件名在前; 超过 peek 个折成 +n。 */
/** 一项: 字符串是只读小片; 对象可带数 (count, 字后小字) 与点法 (onClick, 如按标签筛选), on 是当前选中。 */
export type KitChip = string | { text: string; count?: number; on?: boolean; onClick?: () => void };
const chipKey = (c: KitChip) => (typeof c === "string" ? c : c.text);

function Chip({ c, path }: { c: KitChip; path?: boolean }) {
  if (typeof c !== "string") {
    const inner = (
      <>
        <span className="truncate">{c.text}</span>
        {c.count !== undefined && <span className={`font-mono tabular-nums ${c.on ? "opacity-80" : "text-sem-text-muted"}`}>{c.count}</span>}
      </>
    );
    if (!c.onClick)
      return (
        <Badge variant={c.on ? "default" : "secondary"} className="max-w-full gap-1 font-normal">
          {inner}
        </Badge>
      );
    return (
      <Button type="button" size="xs" variant={c.on ? "default" : "secondary"} aria-pressed={!!c.on} onClick={c.onClick} className="max-w-full font-normal">
        {inner}
      </Button>
    );
  }
  const k = path ? c.lastIndexOf("/") : -1;
  return (
    <Badge variant="secondary" title={c} className="max-w-full font-mono font-normal">
      <span className="truncate">
        {k > 0 && <span className="text-sem-text-muted">{c.slice(0, k + 1)}</span>}
        {c.slice(k + 1)}
      </span>
    </Badge>
  );
}

/** 一排小片 (#612): 文件 (path 时目录灰), 标签; #2351 起一项可带数与点法 (条目标签点了筛选); 放不下换行, 超过 peek 个折成 +n。 */
export function KitChipList({ items, title, path, peek = KIT_PEEK }: { items: KitChip[]; title?: string; path?: boolean; peek?: number }) {
  const [open, setOpen] = useState(false);
  if (!items.length) return null;
  const shown = open ? items : items.slice(0, peek);
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {title && (
        <span className={MUTED}>
          {title} <span className="font-mono tabular-nums">{items.length}</span>
        </span>
      )}
      <div className="flex min-w-0 flex-wrap gap-1">
        {shown.map((c) => (
          <Chip key={chipKey(c)} c={c} path={path} />
        ))}
        {items.length > peek && (
          <Button variant="outline" size="xs" className="text-sem-text-muted" onClick={() => setOpen((o) => !o)}>
            {open ? "收起" : `+${items.length - peek}`}
          </Button>
        )}
      </div>
    </div>
  );
}

/** 需要你看的一条: onOpen 给了整行可点; arrow 为假时不画 › (点了只处理, 不去别处, list-row.md)。 */
export type KitAttnRow = { id: string; who: string; what: string; text: string; tone?: KitTone; when?: ReactNode; onOpen?: () => void; arrow?: boolean };

/** 需要你看: 一块, 每条 谁 (标题) + 什么事 (语义色圆点标签), 原文在次行, 右侧多久; 没有就不画。 */
export function KitAttention({ rows, title = "需要你看" }: { rows: KitAttnRow[]; title?: string }) {
  if (!rows.length) return null;
  return (
    <Card className="min-w-0 gap-2 py-3 pr-3 pl-4">
      <h2 className="flex items-center gap-2 text-sm font-semibold">
        <BellRing aria-hidden className="size-4 text-sem-warning" />
        {title}
        <span className="text-xs font-normal tabular-nums text-sem-text-muted">{rows.length}</span>
      </h2>
      <KitRowGroup>
        {rows.map((r) => (
          <KitRow key={r.id} size="sm" title={r.who} sub={<span className="font-mono">{r.text}</span>} badges={[{ text: r.what, tone: r.tone ?? "warning" }]} value={r.when && <span className="text-xs">{r.when}</span>} onOpen={r.onOpen} arrow={r.arrow ?? true} lines={1} />
        ))}
      </KitRowGroup>
    </Card>
  );
}

/** 自上次查看以来: 一条横排, 计数有数才着色, 来自谁, 右侧动作; 没有变化时一句 quiet。 */
export function KitDigest({ title, items, quiet, note, action }: { title: string; items: KitCell[]; quiet?: string; note?: ReactNode; action?: ReactNode }) {
  const calm = !items.length;
  return (
    <Card className="min-w-0 flex-row flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-xs">
      <Eye aria-hidden className={`${ICON} text-sem-text-muted`} />
      <span className="text-sem-text-muted">{title}</span>
      {calm ? (
        <span className="text-sem-text-muted">{quiet ?? "没有新变化"}</span>
      ) : (
        items.map((c, i) => (
          <span key={`${c.label}-${i}`} title={c.hint} className={`tabular-nums ${c.tone && c.tone !== "default" ? `font-medium ${KIT_TEXT[c.tone]}` : "font-medium"}`}>
            {c.value} {c.label}
          </span>
        ))
      )}
      {note && <span className="text-sem-text-muted">{note}</span>}
      {action && <span className="ml-auto">{action}</span>}
    </Card>
  );
}
