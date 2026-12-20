import type { FlowKindInfo, FlowNodeType } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { useRef, useState, type PointerEvent } from "react";
import { FLOW_POINT } from "./flow-model";

// 编排器左侧节点库 (#819, 界面部位 ui.workflow.palette): 点一下加到画布 (选中节点后面或视口中央), 按住拖到画布上松手放在松手处
// 拖用指针事件自己做 (蓝图画布的放下只认变量与子图): 按下抓住指针, 挪过阈值才算拖, 影子跟手, 松手问画布收不收
const DRAG_PX = 5;
type Ghost = { type: FlowNodeType; title: string; x: number; y: number };

export function FlowPalette({ kinds, disabled, onAdd, onDrop }: { kinds: FlowKindInfo[]; disabled: boolean; onAdd: (t: FlowNodeType) => void; onDrop: (t: FlowNodeType, clientX: number, clientY: number) => boolean }) {
  const [ghost, setGhost] = useState<Ghost | null>(null);
  const press = useRef<{ x: number; y: number; dragged: boolean } | null>(null);
  const down = (e: PointerEvent<HTMLButtonElement>) => {
    if (disabled || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    press.current = { x: e.clientX, y: e.clientY, dragged: false };
  };
  const move = (k: FlowKindInfo, e: PointerEvent<HTMLButtonElement>) => {
    const p = press.current;
    if (!p) return;
    if (!p.dragged && Math.hypot(e.clientX - p.x, e.clientY - p.y) < DRAG_PX) return;
    p.dragged = true;
    setGhost({ type: k.type, title: k.title, x: e.clientX, y: e.clientY });
  };
  const up = (k: FlowKindInfo, e: PointerEvent<HTMLButtonElement>) => {
    const p = press.current;
    setGhost(null);
    if (p?.dragged) onDrop(k.type, e.clientX, e.clientY);
  };
  const click = (k: FlowKindInfo) => {
    const p = press.current;
    press.current = null;
    if (!p?.dragged) onAdd(k.type);
  };
  return (
    <aside className="flex flex-col gap-1.5 overflow-y-auto" aria-label="节点库" data-point={FLOW_POINT.palette}>
      <span className="px-1 text-xs text-muted-foreground">节点库 · 拖到画布, 或点一下接在选中的后面</span>
      {kinds.map((k) => (
        <Button
          key={k.type}
          variant="outline"
          className="h-auto cursor-grab touch-none flex-col items-start gap-0.5 py-2 text-left whitespace-normal active:cursor-grabbing"
          disabled={disabled}
          onPointerDown={down}
          onPointerMove={(e) => move(k, e)}
          onPointerUp={(e) => up(k, e)}
          onPointerCancel={() => ((press.current = null), setGhost(null))}
          onClick={() => click(k)}
          data-testid={`flow-add-${k.type}`}
        >
          <span className="text-sm">{k.title}</span>
          <span className="text-xs font-normal text-muted-foreground">{k.hint}</span>
        </Button>
      ))}
      {ghost && (
        <div aria-hidden className="pointer-events-none fixed z-50 rounded-md border border-primary bg-popover px-3 py-1.5 text-sm shadow-md" style={{ left: ghost.x + 8, top: ghost.y + 8 }} data-testid="flow-drag-ghost">
          {ghost.title}
        </div>
      )}
    </aside>
  );
}
