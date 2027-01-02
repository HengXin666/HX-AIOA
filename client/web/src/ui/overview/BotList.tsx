import { Button } from "@hx/ui/ui/button";
import { useState } from "react";
import { TONE } from "../kit";
import type { BotRow } from "./BotBoard";
import { partsOf } from "./BotChart";
import { WAIT_COLOR, type WaitLane } from "./BotWait";
import { ago, cellsOf, CELLS, issueOf, listRows, PATHS_TARGET, stepOf, tally, type Lane, type Listed } from "./bot-list";

// Agent 看板「一览」(#2215, 议题 #31165, 图例见 #2215): 顶栏四块数字, 等我确认摊成卡片, 每行 状态 · 谁 · 在干什么 · 干到哪 · 卡在哪 · PR · 近 3 小时。
// 切点: ui.overview.bots.list (整块), ui.overview.bots.tally (顶栏数字), ui.overview.bots.wait (等我确认卡片), 与时间轴视图同挂在 ui.overview.bots 下。

export const LANE: Record<Lane, { text: string; group: string; color: string; glyph: string }> = {
  stuck: { text: "卡住", group: "卡住 · 要人处理", color: TONE.danger, glyph: "■" },
  wait: { text: "等你确认", group: "等你确认", color: WAIT_COLOR, glyph: "◆" },
  work: { text: "在干", group: "在干", color: TONE.success, glyph: "●" },
  idle: { text: "空转", group: "空转 · 步骤没收尾", color: TONE.muted, glyph: "○" },
};

const PR_TONE = { ok: TONE.success, merged: TONE.success, red: TONE.danger, conflict: TONE.danger, run: TONE.info } as const;
const PR_TEXT = { ok: "绿", merged: "已合入", red: "CI 红", conflict: "冲突", run: "CI 跑着" } as const;
const tint = (c: string, p = 14) => `color-mix(in oklab, ${c} ${p}%, transparent)`;
const COLS = "grid-cols-[5.5rem_7rem_minmax(0,1.1fr)_minmax(0,1.5fr)_minmax(0,1.1fr)_7.5rem_10rem]";

function Kpi({ n, unit, label, color, goal }: { n: number; unit?: string; label: string; color: string; goal?: number }) {
  return (
    <div className="rounded-lg border border-sem-border px-3 py-2">
      <div className="text-2xl font-bold tabular-nums" style={{ color }}>
        {n}
        {unit && <span className="ml-1 text-sm font-semibold">{unit}</span>}
      </div>
      <div className="text-xs text-sem-text-muted">{label}</div>
      {goal !== undefined && (
        <div className="mt-1.5 h-1.5 rounded-full bg-sem-muted">
          <div className="h-full rounded-full" style={{ width: `${Math.min(100, goal * 100)}%`, background: color }} />
        </div>
      )}
    </div>
  );
}

function Steps({ at, of, color }: { at: number; of: number; color: string }) {
  return (
    <span className="mr-1.5 inline-flex shrink-0 gap-0.5 align-middle" aria-hidden>
      {Array.from({ length: of }, (_, i) => (
        <b key={i} className="inline-block h-1.5 w-3 rounded-sm" style={{ background: i + 1 < at ? tint(color, 50) : i + 1 === at ? color : "var(--sem-muted)" }} />
      ))}
    </span>
  );
}

function Cells({ row, now, color }: { row: BotRow; now: number; color: string }) {
  const on = cellsOf(partsOf(row, now), now);
  return (
    <div className="grid h-3 gap-px" style={{ gridTemplateColumns: `repeat(${CELLS + 1}, 1fr)` }} aria-label="近 3 小时活动, 每格 5 分钟">
      {on.map((x, i) => (
        <i key={i} className="rounded-[1px]" style={{ background: x ? color : "var(--sem-muted)" }} />
      ))}
    </div>
  );
}

function Row({ x, now }: { x: Listed; now: number }) {
  const { row: r, lane } = x;
  const l = LANE[lane];
  const st = stepOf(r);
  const issue = issueOf(r);
  const since = Date.parse(r.step_since ?? r.current?.since ?? r.last);
  const quiet = now - Date.parse(r.last);
  const stuck = r.blocked ?? (lane === "idle" ? `${ago(quiet)} 没动静, 步骤没收尾` : lane === "wait" ? `要你处理 ${r.attention} 件` : "");
  return (
    <div className={`grid ${COLS} items-center gap-2.5 rounded-md px-2 py-1.5 text-[13px] hover:bg-sem-muted`}>
      <span className="truncate rounded-full border px-2 py-px text-center text-xs font-semibold" style={{ color: l.color, borderColor: tint(l.color, 40), background: tint(l.color, 10) }}>
        {l.glyph} {l.text}
        {lane === "work" && r.sessions > 1 ? ` ×${r.sessions}` : ""}
      </span>
      <span className="truncate font-semibold" title={r.branch}>
        {r.label}
      </span>
      <span className="truncate" title={r.issue_title}>
        {issue && <span className="mr-1 font-semibold text-sem-info">{issue}</span>}
        {r.issue_title ?? r.space ?? ""}
      </span>
      <span className="flex min-w-0 items-center">
        {st && <Steps at={st.at} of={st.of} color={l.color} />}
        <span className="truncate">
          {st && <strong className="mr-1">第 {st.at}/{st.of} 步</strong>}
          {r.step_title ?? r.current?.target ?? ""}
          <span className="text-sem-text-muted"> · {ago(now - since)}</span>
        </span>
      </span>
      <span className="truncate font-semibold" style={{ color: r.blocked || lane !== "work" ? l.color : undefined }} title={stuck}>
        {stuck || <span className="font-normal text-sem-text-muted">—</span>}
      </span>
      <span className="truncate text-xs">
        {r.pr ? (
          <>
            <a href={r.pr.url} target="_blank" rel="noreferrer" className="text-sem-info hover:underline">
              #{r.pr.n}
            </a>
            <span className="ml-1 rounded px-1" style={{ color: PR_TONE[r.pr.ci], background: tint(PR_TONE[r.pr.ci]) }}>
              {r.pr.text ?? PR_TEXT[r.pr.ci]}
            </span>
          </>
        ) : (
          <span className="text-sem-text-muted">还没 PR</span>
        )}
      </span>
      <Cells row={r} now={now} color={l.color} />
    </div>
  );
}

export function BotList({ rows, now, wait }: { rows: BotRow[]; now: number; wait: WaitLane }) {
  const [showFolded, setShowFolded] = useState(false);
  const { listed, folded } = listRows(rows, now);
  const t = tally(listed, folded.length, wait.items.length);
  const oldest = wait.items.reduce((m, w) => Math.min(m, w.from), now);
  const reasons = [...new Set(listed.filter((x) => x.lane === "stuck").map((x) => (x.row.pr?.ci === "conflict" ? "冲突" : x.row.pr?.ci === "red" ? "CI 红" : "等别人")))];
  return (
    <div className="flex flex-col gap-3" data-point="ui.overview.bots.list">
      <div className="grid grid-cols-[1.6fr_1fr_1fr_1fr] gap-2.5" data-point="ui.overview.bots.tally">
        <Kpi n={t.work} unit={`人在干 · ${t.paths} 路`} label={t.short ? `离目标 ${PATHS_TARGET}+ 还差 ${t.short} 路` : `到了 ${PATHS_TARGET}+ 路`} color={TONE.success} goal={t.paths / PATHS_TARGET} />
        <Kpi n={t.wait} label={`◆ 等你确认${t.wait ? ` · 最久 ${ago(now - oldest)}` : ""}`} color={WAIT_COLOR} />
        <Kpi n={t.stuck} label={`■ 卡住${reasons.length ? ` · ${reasons.join(" · ")}` : ""}`} color={TONE.danger} />
        <Kpi n={t.idle} label="○ 空转 · 步骤没收尾" color={TONE.muted} />
      </div>
      {folded.length > 0 && (
        <p className="-mt-1 text-xs text-sem-text-muted">
          另有 {folded.length} 个会话没计划也没卡点 (只接入, 读文件, 巡检, 调度), 已收起 ·{" "}
          <Button size="xs" variant="link" className="h-auto p-0 text-xs" onClick={() => setShowFolded(!showFolded)}>
            {showFolded ? "收起" : "展开"}
          </Button>
          {showFolded && <span className="block truncate">{folded.map((r) => r.label).join(" · ")}</span>}
        </p>
      )}
      {(wait.items.length > 0 || wait.ignored > 0) && (
        <div className="rounded-lg border px-3 py-2.5" style={{ borderColor: tint(WAIT_COLOR, 40), background: tint(WAIT_COLOR, 6) }} data-point="ui.overview.bots.wait">
          <div className="mb-2 flex items-center gap-2 text-sm font-semibold" style={{ color: WAIT_COLOR }}>
            ◆ 等你确认 {wait.items.length}
            <span className="text-xs font-normal text-sem-text-muted">只放要你本人拍板的; 忽略只藏在本机</span>
            {wait.ignored > 0 && (
              <Button size="xs" variant="link" className="ml-auto h-auto p-0 text-xs text-sem-text-muted" onClick={wait.onRestore}>
                已忽略 {wait.ignored} · 放回
              </Button>
            )}
          </div>
          <div className="grid grid-cols-4 gap-2">
            {[...wait.items]
              .sort((a, b) => a.from - b.from)
              .map((w) => (
                <div key={w.id} className="min-w-0 rounded-md border border-sem-border bg-sem-background px-2.5 py-2 text-xs">
                  <div className="truncate text-[13px]">{w.title}</div>
                  <div className="text-sem-text-muted">
                    {w.who ? `${w.who} · ` : ""}
                    <b style={{ color: WAIT_COLOR }}>{w.ask ?? "等你确认"}</b> · 已等 {ago(now - w.from)}
                  </div>
                  <div className="mt-1 flex gap-3">
                    {w.href && (
                      <a href={w.href} className="text-sem-info hover:underline">
                        去看 ↗
                      </a>
                    )}
                    <Button size="xs" variant="link" className="h-auto p-0 text-xs text-sem-text-muted" onClick={() => wait.onIgnore(w.id)}>
                      忽略
                    </Button>
                  </div>
                </div>
              ))}
          </div>
        </div>
      )}
      <div>
        <div className={`grid ${COLS} gap-2.5 border-b border-sem-border px-2 pb-1 text-[11px] text-sem-text-muted`}>
          <span>状态</span>
          <span>谁</span>
          <span>在干什么</span>
          <span>干到哪</span>
          <span>卡在哪</span>
          <span>PR · CI</span>
          <span className="flex justify-between">
            <span>3h 前</span>
            <span>现在</span>
          </span>
        </div>
        {listed.length === 0 && <p className="px-2 py-3 text-xs text-sem-text-muted">没有在途的事</p>}
        {(["stuck", "wait", "work", "idle"] as const).map((lane) => {
          const xs = listed.filter((x) => x.lane === lane);
          if (!xs.length) return null;
          const l = LANE[lane];
          return (
            <div key={lane}>
              <div className="px-2 pt-2.5 pb-1 text-xs font-semibold">
                <span style={{ color: l.color }}>{l.glyph}</span> {l.group} <span className="font-normal text-sem-text-muted">{xs.length}</span>
              </div>
              {xs.map((x) => (
                <Row key={x.row.id} x={x} now={now} />
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
