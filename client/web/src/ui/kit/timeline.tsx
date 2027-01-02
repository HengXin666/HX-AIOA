import { Button } from "@hx/ui/ui/button";
import { Timeline } from "@hx/ui/ui/timeline";
import { useState, type ReactNode } from "react";
import { HX_TONE } from "./metric";
import type { KitTone } from "./tone.gen";

// 通用时间线 (插件界面 1.13 timeline, 与安卓 KitTimeline 同名): 底层是 HX-UI Timeline, 没给语气的节点画成弱色; Agent 动态日志另有 KitRail
export type KitTimelineItem = { id: string; time?: ReactNode; title: string; text?: string; tone?: KitTone; icon?: ReactNode; who?: string };

/** 时间线: 默认露前 peek 条, 其余点 "还有 n 条" 展开; 没有条目给 empty 一句。 */
export function KitTimeline({ items, peek, empty }: { items: KitTimelineItem[]; peek?: number; empty?: string }) {
  const [all, setAll] = useState(false);
  if (!items.length) return <p className="py-3 text-xs text-sem-text-muted">{empty ?? "暂无"}</p>;
  const shown = all || !peek ? items : items.slice(0, peek);
  const rest = items.length - shown.length;
  return (
    <div data-kit="timeline" className="flex min-w-0 flex-col gap-2">
      <Timeline items={shown.map((x) => ({ key: x.id, title: x.title, text: x.text, time: x.time, who: x.who, tone: HX_TONE[x.tone ?? "muted"], icon: x.icon }))} />
      {rest > 0 && (
        <Button type="button" variant="ghost" size="xs" className="self-start text-sem-text-muted" onClick={() => setAll(true)}>
          还有 {rest} 条
        </Button>
      )}
    </div>
  );
}
