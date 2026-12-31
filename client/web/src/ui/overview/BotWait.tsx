import { X } from "lucide-react";
import { Button } from "@hx/ui/ui/button";
import { TONE } from "../kit";
import { clock, ledger, span, type Cluster } from "./bot-timeline";
import { openNeedMe } from "../shell/SidebarFly";

// Agent 看板 #2181 照 Bot 工作面板 v1.5.6 加的两张小卡: 分段卡里的账 (有效 / 空档 / 并发), 点「等我确认」琥珀轨出的卡 (打开 / 忽略)。
export const WAIT_COLOR = TONE.amber;

/** 等我确认的一件事 (#2181): 从什么时候开始等我, 点了去哪; 由 BotBoard 从 "需要我" 算出来。 */
export type WaitItem = { id: string; title: string; from: number; href?: string; who?: string; ask?: string };
export type WaitLane = { items: WaitItem[]; ignored: number; onIgnore: (id: string) => void; onRestore: () => void };

/** 分段卡的账 (#2181): 有效 (重叠只算一次) / 空档 / 并发, 为 0 的不写。 */
export function Ledger({ c }: { c: Cluster }) {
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
export function WaitCard({ items, now, left, top, onIgnore, onClose }: { items: WaitItem[]; now: number; left: number; top: number; onIgnore: (id: string) => void; onClose: () => void }) {
  return (
    <div role="dialog" aria-label="等我确认" className="absolute z-20 w-64 rounded-lg border border-sem-border bg-sem-background p-2.5 text-xs shadow-lg" style={{ left, top }}>
      <div className="mb-1 flex items-center gap-1.5">
        <span className="size-2 rounded-full" style={{ background: WAIT_COLOR }} />
        <strong className="min-w-0 flex-1 truncate text-sm">等我确认 {items.length}</strong>
        {/* 处理在 "需要我" 一处做 (#2426), 这里只看时间轴上哪段在等 */}
        <Button size="xs" variant="ghost" onClick={() => (onClose(), openNeedMe())}>
          去需要我
        </Button>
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
