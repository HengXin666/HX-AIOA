import { X } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { Button } from "@hx/ui/ui/button";
import { KitSegment, TONE } from "../kit";
import {
  anchoredScroll,
  clampZoom,
  clock,
  clusters,
  depth,
  fracOf,
  isRange,
  ledger,
  partAt,
  probeLabel,
  RANGES,
  span,
  ticks,
  timeAt,
  windowFor,
  zoomStep,
  type Cluster,
  type Part,
  type Range,
} from "./bot-timeline";
import type { BotRow } from "./BotBoard";

// Agent 看板的时间轴 (#17938, 照 Orca「Bot 工作面板」): 左列成员, 右边一人一条紧凑轨道, 顶上刻度尺; 相邻时段在屏上连成一块, 每块都能点开看明细;
// #2181 照 v1.5.6: 最上一行是「等我确认」琥珀轨 (叠得越多越深, 点块出卡片可打开或忽略, 轨尾恢复), 同时跑几路时绿点变数字, 轨道里重叠的时段叠一层深色, 明细卡写 有效 / 空档 / 并发。
// 拖动 (手指) 或悬停 (鼠标) 出一条竖线, 刻度尺上读时刻, 手指下那一行读值 (在干活哪段 / 空闲); 范围 4 档 + 缩放 (按钮 1/2/4×, Ctrl+滚轮或双指 1 到 8×, 缩放后横向拖刻度尺或滚动平移)。
const RANGE_KEY = "aioa.botboard.range";
const ROW_H = 30;
const RULER_H = 22;
const DRAG_PX = 6;
const STATE_TEXT: Record<BotRow["state"], string> = { working: "在干活", idle: "歇着", quiet: "安静" };
const STATE_COLOR: Record<BotRow["state"], string> = { working: TONE.success, idle: TONE.warning, quiet: TONE.muted };
const WAIT_COLOR = TONE.amber;
/** 并发层: 叠在块上的深色 (同一色相压暗, 明暗主题都看得出) */
const MULTI_BG = "color-mix(in oklab, var(--sem-text) 45%, transparent)";

/** 等我确认的一件事 (#2181): 从什么时候开始等我, 点了去哪; 由 BotBoard 从 "需要我" 算出来。 */
export type WaitItem = { id: string; title: string; from: number; href?: string };
export type WaitLane = { items: WaitItem[]; ignored: number; onIgnore: (id: string) => void; onRestore: () => void };

export const partsOf = (r: BotRow, now: number): Part[] => [
  ...(r.days ?? []).filter((d) => d.day !== r.today.day).flatMap((d) => (d.segs ?? []).map(([a, b]) => ({ a: Date.parse(a), b: Date.parse(b) }))),
  ...(r.today.segs ?? []).map(([a, b], i, all) => ({ a: Date.parse(a), b: i === all.length - 1 && r.running ? Math.max(now, Date.parse(b)) : Date.parse(b) })),
];

type Probe = { x: number; row: number };
type Open = { row: number; c: Cluster; left: number; top: number };

export function BotChart({ rows, now, todayOf, wait }: { rows: BotRow[]; now: number; todayOf: (r: BotRow) => string; wait?: WaitLane }) {
  const [range, setRange] = useState<Range>(() => {
    const v = localStorage.getItem(RANGE_KEY);
    return isRange(v) ? v : "day";
  });
  const [zoom, setZoom] = useState(1);
  const [visible, setVisible] = useState(0);
  const [scrollX, setScrollX] = useState(0);
  const [probe, setProbe] = useState<Probe | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const [waitOpen, setWaitOpen] = useState<{ a: number; b: number; left: number; top: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const vp = useRef<HTMLDivElement>(null);
  const pending = useRef<{ zoom: number; scroll: number } | null>(null);
  const period = windowFor(range, now);
  const width = Math.max(1, visible * zoom);
  const lanes = useMemo(() => rows.map((r) => partsOf(r, now)), [rows, now]);
  const blocks = useMemo(() => lanes.map((ps) => clusters(ps, period, width)), [lanes, period.from, period.to, width]);
  const multi = useMemo(() => lanes.map((ps) => depth(ps, 2)), [lanes]);
  const showWait = !!wait && (wait.items.length > 0 || wait.ignored > 0);
  const waitParts = useMemo(() => (wait?.items ?? []).map((w) => ({ a: w.from, b: Math.max(now, w.from + 60_000) })), [wait?.items, now]);
  const waitLayers = useMemo(() => depth(waitParts), [waitParts]);
  const top0 = RULER_H + (showWait ? ROW_H : 0);

  useLayoutEffect(() => {
    const el = vp.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setVisible(el.clientWidth));
    ro.observe(el);
    setVisible(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (pending.current && vp.current && pending.current.zoom === zoom) vp.current.scrollLeft = pending.current.scroll;
    pending.current = null;
  }, [zoom]);

  const zoomAround = (next: number, anchor = 0.5) => {
    const el = vp.current;
    const z = clampZoom(next);
    if (!el || Math.abs(z - zoom) < 1e-3) return;
    pending.current = { zoom: z, scroll: z === 1 ? 0 : anchoredScroll(el.scrollLeft, el.clientWidth, zoom, z, anchor) };
    setZoom(z);
    setOpen(null);
  };
  const pickRange = (r: Range) => {
    setRange(r);
    localStorage.setItem(RANGE_KEY, r);
    pending.current = { zoom: 1, scroll: 0 };
    setZoom(1);
    setOpen(null);
  };

  // Ctrl/⌘ + 滚轮, 或在刻度尺上滚轮: 以光标为锚缩放 (要非被动监听才能拦住页面缩放)
  useEffect(() => {
    const el = vp.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      const onRuler = (e.target as Element).closest("[data-ruler]");
      if (!e.ctrlKey && !e.metaKey && !onRuler) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      zoomAround(zoom * Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.006), (e.clientX - rect.left) / rect.width);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  });

  // 手势: 一指横拖 = 读值 (竖线跟着走), 刻度尺上一指横拖 = 平移, 两指 = 缩放; 鼠标悬停就读值
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ kind: "tap" | "scrub" | "pan" | "pinch"; x0: number; y0: number; scroll0: number; dist0: number; zoom0: number; moved: boolean } | null>(null);
  const locate = (clientX: number, clientY: number): Probe | null => {
    const el = vp.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const x = clientX - rect.left + el.scrollLeft;
    const row = Math.floor((clientY - rect.top - top0) / ROW_H);
    if (x < 0 || x > width) return null;
    return { x, row: row >= 0 && row < rows.length ? row : -1 };
  };
  const down = (e: RPointerEvent<HTMLDivElement>) => {
    pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const el = vp.current!;
    if (pts.current.size === 2) {
      const [p, q] = [...pts.current.values()];
      gesture.current = { kind: "pinch", x0: (p!.x + q!.x) / 2, y0: 0, scroll0: el.scrollLeft, dist0: Math.hypot(p!.x - q!.x, p!.y - q!.y), zoom0: zoom, moved: true };
      setProbe(null);
      return;
    }
    if (e.pointerType === "mouse") return;
    const onRuler = !!(e.target as Element).closest("[data-ruler]");
    gesture.current = { kind: onRuler ? "pan" : "tap", x0: e.clientX, y0: e.clientY, scroll0: el.scrollLeft, dist0: 0, zoom0: zoom, moved: false };
  };
  const move = (e: RPointerEvent<HTMLDivElement>) => {
    if (pts.current.has(e.pointerId)) pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    const el = vp.current!;
    if (e.pointerType === "mouse" && !g) return setProbe(locate(e.clientX, e.clientY));
    if (!g) return;
    if (g.kind === "pinch" && pts.current.size >= 2) {
      const [p, q] = [...pts.current.values()];
      const rect = el.getBoundingClientRect();
      zoomAround(g.zoom0 * (Math.hypot(p!.x - q!.x, p!.y - q!.y) / Math.max(1, g.dist0)), (g.x0 - rect.left) / rect.width);
      return;
    }
    const dx = e.clientX - g.x0;
    if (g.kind === "pan") {
      if (Math.abs(dx) > DRAG_PX) g.moved = true;
      el.scrollLeft = g.scroll0 - dx;
      return;
    }
    if (g.kind === "tap" && Math.abs(dx) > DRAG_PX && Math.abs(dx) > Math.abs(e.clientY - g.y0)) {
      g.kind = "scrub";
      g.moved = true;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* 合成事件没有真指针, 不抓也能读值 */
      }
      setOpen(null);
    }
    if (g.kind === "scrub") setProbe(locate(e.clientX, e.clientY));
  };
  const up = (e: RPointerEvent<HTMLDivElement>) => {
    pts.current.delete(e.pointerId);
    if (pts.current.size) return;
    const g = gesture.current;
    // 轻点空白处收起读值与明细; 拖过的松手后读值留着, 再点一下才收
    if (g?.kind === "tap" && !g.moved && !(e.target as Element).closest("button,[role=button]")) {
      setProbe(null);
      setOpen(null);
      setWaitOpen(null);
    }
    setTimeout(() => (gesture.current = null), 0);
  };
  const cancel = (e: RPointerEvent<HTMLDivElement>) => {
    pts.current.delete(e.pointerId);
    gesture.current = null;
    setProbe(null);
  };

  const tickList = ticks(period, width);
  const nowF = fracOf(period, now);
  const probeT = probe ? timeAt(period, probe.x / width) : 0;
  const probeRow = probe && probe.row >= 0 ? rows[probe.row] : undefined;
  const probeHit = probe && probe.row >= 0 ? partAt(lanes[probe.row] ?? [], probeT) : undefined;
  const rangeLabel = `${clock(period.from)} – ${range === "day" ? "24:00" : clock(period.to)}`;

  const tap = (row: number, c: Cluster, target: HTMLElement) => {
    if (gesture.current?.moved) return;
    const b = box.current!.getBoundingClientRect();
    const r = target.getBoundingClientRect();
    setProbe(null);
    setWaitOpen(null);
    setOpen((o) => (o && o.row === row && o.c.a === c.a ? null : { row, c, left: Math.min(Math.max(8, r.left - b.left), b.width - 248), top: r.bottom - b.top + 4 }));
  };
  const tapWait = (a: number, bEnd: number, target: HTMLElement) => {
    if (gesture.current?.moved) return;
    const b = box.current!.getBoundingClientRect();
    const r = target.getBoundingClientRect();
    setProbe(null);
    setOpen(null);
    setWaitOpen((o) => (o && o.a === a ? null : { a, b: bEnd, left: Math.min(Math.max(8, r.left - b.left), b.width - 264), top: r.bottom - b.top + 4 }));
  };

  return (
    <div ref={box} className="relative flex flex-col gap-2" data-point="ui.overview.bots.timeline">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-sem-text-muted">
        <div className="flex items-center gap-3">
          <Legend color={TONE.info} text="已记录" />
          <Legend color={TONE.success} text="进行中" />
          <Legend color={MULTI_BG} text="并发" />
          {showWait && <Legend color={WAIT_COLOR} text="等我确认" />}
          <Legend color={TONE.warning} line text="当前" />
        </div>
        <div className="flex items-center gap-1.5">
          <time className="hidden tabular-nums sm:inline">{rangeLabel}</time>
          <KitSegment label="时间范围" options={RANGES.map((r) => ({ value: r.id, label: r.label }))} value={range} onChange={pickRange} />
          <Button
            size="xs"
            variant="secondary"
            onClick={() => zoomAround(zoomStep(zoom))}
            title="点击切换 1/2/4×; Ctrl+滚轮, 刻度尺上滚轮或双指在 1 到 8× 间缩放, 放大后横拖刻度尺平移"
            aria-label={zoom >= 4 ? "还原时间轴" : "放大时间轴"}
            className="min-w-9 tabular-nums"
          >
            {zoom % 1 ? zoom.toFixed(1) : zoom}×
          </Button>
        </div>
      </div>
      <div className="flex">
        <div className="w-24 shrink-0 sm:w-40">
          <div className="flex items-end truncate pb-0.5 text-[10px] text-sem-text-muted" style={{ height: RULER_H }}>
            成员 (北京时间)
          </div>
          {showWait && (
            <div className="flex items-center gap-1.5 rounded-l-md pr-2 pl-1" style={{ height: ROW_H, background: `color-mix(in oklab, ${WAIT_COLOR} 14%, transparent)` }} data-point="ui.overview.bots.wait">
              <span className="min-w-0 flex-1 truncate text-xs font-medium" style={{ color: WAIT_COLOR }}>
                等我确认 {wait!.items.length}
              </span>
              {wait!.ignored > 0 && (
                <Button size="xs" variant="link" className="h-auto shrink-0 p-0 text-[10px] text-sem-text-muted" onClick={wait!.onRestore} title="把本机忽略的放回轨上">
                  已忽略 {wait!.ignored}
                </Button>
              )}
            </div>
          )}
          {rows.map((r, i) => (
            <div key={r.id} className={`flex items-center gap-1.5 pr-2 ${probe?.row === i ? "bg-sem-muted" : ""}`} style={{ height: ROW_H }} title={r.step ? `第 ${r.step} 步${r.step_title ? ` · ${r.step_title}` : ""}` : STATE_TEXT[r.state]}>
              {r.state === "working" && r.sessions > 1 ? (
                <span aria-label={`${STATE_TEXT[r.state]} · 同时 ${r.sessions} 路`} className="flex size-3.5 shrink-0 items-center justify-center rounded-full text-[9px] font-semibold leading-none tabular-nums text-sem-background" style={{ background: STATE_COLOR[r.state] }}>
                  {r.sessions}
                </span>
              ) : (
                <span aria-label={STATE_TEXT[r.state]} className="size-2 shrink-0 rounded-full" style={{ background: STATE_COLOR[r.state] }} />
              )}
              <span className="min-w-0 flex-1 truncate text-xs font-medium" style={r.state === "working" ? { color: TONE.success } : undefined}>{r.label}{r.agent && r.agent !== "main" ? ` · ${r.agent}` : ""}</span>
              {r.attention > 0 && <span className="shrink-0 text-[10px]" style={{ color: TONE.danger }}>{r.attention}</span>}
              <span className="hidden shrink-0 text-[10px] tabular-nums text-sem-text-muted sm:inline">{todayOf(r)}</span>
            </div>
          ))}
        </div>
        <div
          ref={vp}
          className="relative min-w-0 flex-1 overflow-x-auto overflow-y-hidden select-none"
          style={{ touchAction: "pan-y" }}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={cancel}
          onPointerLeave={(e) => e.pointerType === "mouse" && setProbe(null)}
          onScroll={(e) => setScrollX(e.currentTarget.scrollLeft)}
          aria-label="北京时间工作时间轴"
        >
          <div className="relative" style={{ width, height: top0 + ROW_H * rows.length }}>
            <div data-ruler className="absolute inset-x-0 top-0 cursor-ew-resize border-b border-sem-border" style={{ height: RULER_H, touchAction: "none" }}>
              {tickList.map((t, i) => (
                <span
                  key={i}
                  className={`absolute top-0.5 text-[10px] tabular-nums text-sem-text-muted ${(probe && Math.abs(t.f * width - probe.x) < 40) || (nowF >= 0 && nowF <= 1 && Math.abs(t.f - nowF) * width < 40) ? "invisible" : ""}`}
                  style={{ left: `${t.f * 100}%`, transform: i === 0 ? "none" : i === tickList.length - 1 ? "translateX(-100%)" : "translateX(-50%)" }}
                >
                  {t.label}
                </span>
              ))}
            </div>
            {tickList.map((t, i) => (
              <span key={i} aria-hidden className="absolute bottom-0 w-px bg-sem-border/60" style={{ left: `${t.f * 100}%`, top: RULER_H }} />
            ))}
            {showWait && (
              <div className="absolute inset-x-0" style={{ top: RULER_H, height: ROW_H, background: `color-mix(in oklab, ${WAIT_COLOR} 14%, transparent)` }}>
                {waitLayers.map((l) => {
                  const a = Math.max(l.a, period.from);
                  const b = Math.min(l.b, period.to);
                  if (b <= a) return null;
                  const left = fracOf(period, a) * width;
                  return (
                    <span
                      key={l.a}
                      role="button"
                      tabIndex={0}
                      onClick={(e) => tapWait(l.a, l.b, e.currentTarget)}
                      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), tapWait(l.a, l.b, e.currentTarget))}
                      aria-label={`等我确认 ${l.n} 件 ${clock(l.a)} 起`}
                      className="absolute top-1/2 h-3 -translate-y-1/2 cursor-pointer rounded-sm outline-offset-1 hover:brightness-110 focus-visible:outline-2"
                      style={{ left, width: Math.max(3, fracOf(period, b) * width - left), background: WAIT_COLOR, opacity: Math.min(1, 0.35 + 0.2 * l.n) }}
                    />
                  );
                })}
              </div>
            )}
            {rows.map((r, i) => (
              <div key={r.id} className={`absolute inset-x-0 ${probe?.row === i ? "bg-sem-muted/70" : ""}`} style={{ top: top0 + i * ROW_H, height: ROW_H }}>
                <span aria-hidden className="absolute inset-x-0 top-1/2 h-px bg-sem-border/50" />
                {(blocks[i] ?? []).map((c) => {
                  const live = r.running && c.b >= now - 1000;
                  const left = fracOf(period, c.a) * width;
                  return (
                    <span
                      key={c.a}
                      role="button"
                      tabIndex={0}
                      onClick={(e) => tap(i, c, e.currentTarget)}
                      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), tap(i, c, e.currentTarget))}
                      aria-label={`${r.label} ${clock(c.a)} 到 ${clock(c.b)}${c.parts.length > 1 ? ` (合并 ${c.parts.length} 段)` : ""}`}
                      className="absolute top-1/2 h-3 -translate-y-1/2 cursor-pointer rounded-sm outline-offset-1 hover:brightness-110 focus-visible:outline-2"
                      style={{ left, width: Math.max(3, fracOf(period, c.b) * width - left), background: live ? TONE.success : TONE.info }}
                    />
                  );
                })}
                {(multi[i] ?? []).map((l) => {
                  const a = Math.max(l.a, period.from);
                  const b = Math.min(l.b, period.to);
                  if (b <= a) return null;
                  const left = fracOf(period, a) * width;
                  return <span key={`m${l.a}`} aria-hidden className="pointer-events-none absolute top-1/2 h-3 -translate-y-1/2 rounded-sm" style={{ left, width: Math.max(2, fracOf(period, b) * width - left), background: MULTI_BG }} />;
                })}
              </div>
            ))}
            {nowF >= 0 && nowF <= 1 && (
              <>
                <span aria-hidden className="pointer-events-none absolute bottom-0 w-0.5" style={{ left: nowF * width - 1, top: RULER_H - 4, background: TONE.warning }} />
                {!(probe && Math.abs(probe.x - nowF * width) < 60) && (
                  <time
                    className="pointer-events-none absolute top-0 z-[5] rounded border bg-sem-background px-1 text-[10px] leading-[16px] tabular-nums"
                    style={{ left: Math.min(Math.max(0, nowF * width - 20), width - 40), color: TONE.warning, borderColor: TONE.warning }}
                  >
                    {clock(now)}
                  </time>
                )}
                {range !== "day" && range !== "work" && nowF > 0.02 && nowF < 0.98 && <span aria-hidden className="pointer-events-none absolute inset-y-0 right-0 bg-sem-muted/30" style={{ left: nowF * width, top: RULER_H }} />}
              </>
            )}
            {probe && (
              <>
                <span aria-hidden className="pointer-events-none absolute bottom-0 border-l border-dashed border-sem-text" style={{ left: probe.x, top: 0 }} />
                <time
                  className="pointer-events-none absolute top-0 z-10 rounded bg-sem-text px-1 text-[10px] leading-[18px] tabular-nums text-sem-background"
                  style={{ left: Math.min(Math.max(scrollX, probe.x - 22), scrollX + visible - (probeT > now ? 72 : 44)) }}
                >
                  {probeLabel(probeT, now)}
                </time>
                {probeRow && (
                  <span
                    role="status"
                    className="pointer-events-none absolute z-10 truncate whitespace-nowrap rounded-md border border-sem-border bg-sem-background px-1.5 py-0.5 text-[11px] shadow-sm"
                    style={{
                      top: Math.max(RULER_H, top0 + probe.row * ROW_H - 22),
                      ...(probe.x - scrollX > visible / 2
                        ? { right: width - probe.x + 6, maxWidth: probe.x - scrollX - 6 }
                        : { left: probe.x + 6, maxWidth: scrollX + visible - probe.x - 6 }),
                    }}
                  >
                    {probeRow.label} · {probeHit ? `在干活 ${clock(probeHit.a)}–${clock(probeHit.b)}` : "空闲"}
                  </span>
                )}
              </>
            )}
          </div>
        </div>
      </div>
      {open && rows[open.row] && <Detail row={rows[open.row]!} c={open.c} left={open.left} top={open.top} onClose={() => setOpen(null)} />}
      {waitOpen && wait && (
        <WaitCard
          items={wait.items.filter((w) => w.from <= waitOpen.b && Math.max(now, w.from + 60_000) >= waitOpen.a)}
          now={now}
          left={waitOpen.left}
          top={waitOpen.top}
          onIgnore={wait.onIgnore}
          onClose={() => setWaitOpen(null)}
        />
      )}
    </div>
  );
}

function Legend({ color, text, faint, line }: { color: string; text: string; faint?: boolean; line?: boolean }) {
  return (
    <span className="flex items-center gap-1">
      <b className={line ? "h-3 w-0.5" : "h-2 w-3 rounded-sm"} style={{ background: color, opacity: faint ? 0.6 : 1 }} />
      {text}
    </span>
  );
}

const SHOWN = 6;
function Detail({ row, c, left, top, onClose }: { row: BotRow; c: Cluster; left: number; top: number; onClose: () => void }) {
  const [all, setAll] = useState(false);
  const list = all ? c.parts : c.parts.slice(0, SHOWN);
  return (
    <div role="dialog" aria-label={`${row.label} 时段明细`} className="absolute z-20 w-60 rounded-lg border border-sem-border bg-sem-background p-2.5 text-xs shadow-lg" style={{ left, top }}>
      <div className="mb-1 flex items-center gap-1.5">
        <span className="size-2 rounded-full" style={{ background: STATE_COLOR[row.state] }} />
        <strong className="min-w-0 flex-1 truncate text-sm">{row.label}</strong>
        <Button size="icon-xs" variant="ghost" aria-label="关闭" onClick={onClose} className="text-sem-text-muted">
          <X />
        </Button>
      </div>
      {row.step && <p className="mb-1 truncate text-sem-text-muted">第 {row.step} 步{row.step_title ? ` · ${row.step_title}` : ""}</p>}
      <p className="mb-1 tabular-nums">
        {clock(c.a)} → {clock(c.b)}
        {c.parts.length > 1 ? ` · 合并 ${c.parts.length} 段` : ""}
      </p>
      <Ledger c={c} />
      <ul className="flex flex-col gap-0.5 tabular-nums text-sem-text-muted">
        {list.map((p) => (
          <li key={p.a}>
            {clock(p.a)} → {clock(p.b)} · {span(p.b - p.a)}
          </li>
        ))}
      </ul>
      {c.parts.length > SHOWN && (
        <Button size="xs" variant="link" className="mt-1 h-auto p-0" onClick={() => setAll(!all)}>
          {all ? "收起" : `查看全部 ${c.parts.length} 段`}
        </Button>
      )}
    </div>
  );
}

/** 分段卡的账 (#2181): 有效 (重叠只算一次) / 空档 / 并发, 为 0 的不写。 */
function Ledger({ c }: { c: Cluster }) {
  const l = ledger(c);
  const chips = [
    { text: `有效 ${span(l.work)}`, color: TONE.success, show: true },
    { text: `空档 ${span(l.idle)}`, color: TONE.muted, show: l.idle >= 60_000 },
    { text: `并发 ${span(l.multi)}`, color: TONE.info, show: l.multi >= 60_000 },
  ].filter((x) => x.show);
  return (
    <div className="mb-1.5 flex flex-wrap gap-1">
      {chips.map((x) => (
        <span key={x.text} className="rounded-full px-1.5 py-px text-[11px] tabular-nums" style={{ color: x.color, background: `color-mix(in oklab, ${x.color} 14%, transparent)` }}>
          {x.text}
        </span>
      ))}
    </div>
  );
}

/** 点琥珀轨上的一块: 这段时间里在等我的事, 每件可打开或忽略 (忽略只存本机, 轨尾 "已忽略 N" 放回)。 */
function WaitCard({ items, now, left, top, onIgnore, onClose }: { items: WaitItem[]; now: number; left: number; top: number; onIgnore: (id: string) => void; onClose: () => void }) {
  return (
    <div role="dialog" aria-label="等我确认" className="absolute z-20 w-64 rounded-lg border border-sem-border bg-sem-background p-2.5 text-xs shadow-lg" style={{ left, top }}>
      <div className="mb-1 flex items-center gap-1.5">
        <span className="size-2 rounded-full" style={{ background: WAIT_COLOR }} />
        <strong className="min-w-0 flex-1 truncate text-sm">等我确认 {items.length}</strong>
        <Button size="icon-xs" variant="ghost" aria-label="关闭" onClick={onClose} className="text-sem-text-muted">
          <X />
        </Button>
      </div>
      <ul className="flex flex-col gap-1">
        {items.map((w) => (
          <li key={w.id} className="flex items-center gap-1.5">
            <span className="min-w-0 flex-1">
              {w.href ? (
                <a href={w.href} className="block truncate text-sem-text hover:underline">
                  {w.title}
                </a>
              ) : (
                <span className="block truncate">{w.title}</span>
              )}
              <span className="block tabular-nums text-sem-text-muted">
                {clock(w.from)} 起 · 已等 {span(now - w.from)}
              </span>
            </span>
            <Button size="xs" variant="ghost" className="shrink-0 text-sem-text-muted" onClick={() => onIgnore(w.id)}>
              忽略
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
