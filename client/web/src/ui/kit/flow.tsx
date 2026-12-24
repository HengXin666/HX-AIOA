import type { DepEdge, ViewFlowState } from "@hx-aioa/protocol";
import { GitBranch, List } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { KitConfirm } from "./confirm";
import { FlowGraph } from "./flow-graph";
import { FlowList } from "./flow-list";
import { FLASH_MS, freshlyNext, type KitFlowItem } from "./flow-parts";
import { KitSegment } from "./picker";
import { KitQuiet } from "./states";

export type { KitFlowItem } from "./flow-parts";
export type KitFlowShow = "list" | "graph";
export type KitFlowProps = {
  items: KitFlowItem[];
  title?: string;
  count?: string;
  graph?: boolean;
  show?: KitFlowShow;
  empty?: string;
  checkLabel?: string;
  onCheck?: (id: string) => void;
  onOpen?: (id: string) => void;
  onLink?: (from: string, to: string) => void;
  onUnlink?: (e: DepEdge) => void;
  unlinkConfirm?: { title: string; description: string; action: string };
};

/** 删线确认写明哪两项 (NextTodo: 删除后, 后续无需再等待前置完成)。 */
function unlinkText(items: KitFlowItem[], e: DepEdge): string | null {
  const a = items.find((i) => i.id === e.from)?.title;
  const b = items.find((i) => i.id === e.to)?.title;
  return a && b ? `删除后, “${b}”无需再等待“${a}”完成。` : null;
}

/**
 * 依赖流 (#1104, 照 NextTodo): 标题行 (分组名 + 计数, 有关系图时右侧 列表 | 关系图 分段), 下面是轨道列表或关系图。
 * 完成, 连线, 删线都交给调用方; 刚变成可做的事项闪一下。
 */
export function KitFlow({ items, title, count, graph, show = "list", empty, checkLabel = "完成", onCheck, onOpen, onLink, onUnlink, unlinkConfirm }: KitFlowProps) {
  const [mode, setMode] = useState<KitFlowShow>(graph ? show : "list");
  const prev = useRef<Map<string, ViewFlowState> | null>(null);
  const [flash, setFlash] = useState<Set<string>>(new Set());
  const [ask, setAsk] = useState<DepEdge | null>(null);
  useEffect(() => {
    const fresh = freshlyNext(prev.current, items);
    prev.current = new Map(items.map((i) => [i.id, i.state]));
    if (!fresh.size) return;
    setFlash(fresh);
    const t = setTimeout(() => setFlash(new Set()), FLASH_MS);
    return () => clearTimeout(t);
  }, [items]);
  const unlink = onUnlink && (unlinkConfirm ? (e: DepEdge) => setAsk(e) : onUnlink);
  return (
    <section data-kit="flow" className="flex min-w-0 flex-col gap-2">
      {(title || count || graph) && (
        <div className="flex min-h-8 items-center justify-between gap-3 px-4">
          <span className="flex items-baseline gap-2 text-[13px] font-semibold text-sem-text-muted">
            {title}
            {count && <span className="font-normal tabular-nums">{count}</span>}
          </span>
          {graph && (
            <KitSegment
              label="看法"
              value={mode}
              onChange={setMode}
              options={[
                { value: "list", label: "列表", icon: <List className="size-3.5" /> },
                { value: "graph", label: "关系图", icon: <GitBranch className="size-3.5" /> },
              ]}
            />
          )}
        </div>
      )}
      {!items.length ? (
        <KitQuiet>{empty ?? "还没有事项"}</KitQuiet>
      ) : mode === "graph" ? (
        <FlowGraph items={items} flash={flash} onLink={onLink} onUnlink={unlink} onUndoLink={onUnlink} />
      ) : (
        <FlowList items={items} flash={flash} onCheck={onCheck} onOpen={onOpen} checkLabel={checkLabel} onGraph={graph ? () => setMode("graph") : undefined} />
      )}
      {ask && unlinkConfirm && (
        <KitConfirm open onOpenChange={(o) => !o && setAsk(null)} title={unlinkConfirm.title} description={unlinkText(items, ask) ?? unlinkConfirm.description} action={unlinkConfirm.action} danger onConfirm={() => onUnlink?.(ask)} />
      )}
    </section>
  );
}
