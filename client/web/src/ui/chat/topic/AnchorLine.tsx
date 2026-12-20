import { Button } from "@hx/ui/ui/button";
import { ChevronsUpDown } from "lucide-react";
import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import { anchorAt, anchorStep } from "../../../core/topic-model";
import { TOPIC_POINT } from "./parts";

/**
 * 切点 ui.chat.topic.anchor 的起点线 (#832 §7.5): "从这里开始", 按住上下拖到别的消息前; 键盘 ↑ / ↓ 一条一条挪。
 * cands: 能收进议题的消息 seq (群流顺序); 行的 DOM id 是 m-<seq>。
 */
export function AnchorLine({ cands, anchor, onMove }: { cands: readonly number[]; anchor: number; onMove: (seq: number) => void }) {
  const drag = useRef(false);
  const rows = () =>
    cands.flatMap((s) => {
      const el = document.getElementById(`m-${s}`);
      return el ? [[s, el.getBoundingClientRect().top] as const] : [];
    });
  const down = (e: PointerEvent<HTMLButtonElement>) => {
    drag.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent<HTMLButtonElement>) => {
    if (!drag.current) return;
    const to = anchorAt(rows(), e.clientY);
    if (to !== null && to !== anchor) onMove(to);
  };
  const up = () => {
    drag.current = false;
  };
  const key = (e: KeyboardEvent) => {
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
    e.preventDefault();
    onMove(anchorStep(cands, anchor, e.key === "ArrowUp" ? -1 : 1));
  };
  return (
    <div className="my-1 flex select-none items-center gap-2 text-xs font-semibold text-warning" data-point={TOPIC_POINT.anchor} data-topic-anchor={anchor}>
      <Button
        size="xs"
        variant="outline"
        className="cursor-ns-resize touch-none border-warning/60 text-warning"
        aria-label="起点线, 按住上下拖动或用方向键改起点"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onKeyDown={key}
      >
        <ChevronsUpDown />
        从这里开始
      </Button>
      <span aria-hidden className="h-0.5 flex-1 rounded-full bg-warning/70" />
      <span className="font-normal text-muted-foreground">拖动改起点</span>
    </div>
  );
}
