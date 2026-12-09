import { Button } from "@hx/ui/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@hx/ui/ui/dialog";
import { ChevronLeft, ChevronRight, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import { type KeyboardEvent, type PointerEvent, type ReactNode, type WheelEvent, useEffect, useRef, useState } from "react";
import { doubleTap, FIT, type View, ZOOM_STEP, zoomTo } from "./zoom";

// 看大图 (#535, 与安卓 kit KitImageViewer 同名): 滚轮 / 按钮缩放, 双击放大或复原, 放大后拖动; 多张时左右翻页; Esc 或点空白关闭; 动作在底部 (更换, 保存)。
// 头像, 群聊消息图片, 云 Agent 图片, 网盘图片都用它。src 还没取到 (undefined) 显示加载中, null 显示取不到。
export type KitImage = { src: string | null | undefined; alt: string };
export type KitViewerAction = { label: string; icon?: ReactNode; onSelect: (index: number) => void };

type Props = {
  images: KitImage[];
  index?: number;
  open: boolean;
  onClose: () => void;
  /** 翻页时告诉调用方, 好按需取下一张的地址 */
  onIndex?: (i: number) => void;
  actions?: KitViewerAction[];
  /** 取不到时的说明 */
  gone?: string;
  /** 头像: 圆形取景, 不给缩放工具 */
  round?: boolean;
};

export function KitImageViewer({ images, index = 0, open, onClose, onIndex, actions = [], gone = "图片取不到了", round }: Props) {
  const [at, setAt] = useState(index);
  const [v, setV] = useState<View>(FIT);
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    if (open) setAt(index);
  }, [open, index]);
  const cur = images[Math.min(at, images.length - 1)];
  const focus = (cx: number, cy: number): [number, number] => {
    const r = box.current?.getBoundingClientRect();
    return r ? [cx - r.left - r.width / 2, cy - r.top - r.height / 2] : [0, 0];
  };
  const flip = (step: -1 | 1) => {
    const next = at + step;
    if (next < 0 || next >= images.length) return;
    setV(FIT);
    setAt(next);
    onIndex?.(next);
  };
  const down = (e: PointerEvent) => {
    if (v.s === 1) return;
    drag.current = { x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    drag.current = { x: e.clientX, y: e.clientY };
    setV((p) => ({ ...p, x: p.x + e.clientX - d.x, y: p.y + e.clientY - d.y }));
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowLeft") flip(-1);
    else if (e.key === "ArrowRight") flip(1);
  };
  // 点图片外的空白关闭; 放大时拖动不算点
  const blank = (e: { target: unknown; currentTarget: unknown }) => e.target === e.currentTarget && v.s === 1 && onClose();
  const stop = { onPointerDown: (e: PointerEvent) => e.stopPropagation(), onDoubleClick: (e: { stopPropagation: () => void }) => e.stopPropagation() };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent data-kit="image-viewer" className={`flex flex-col gap-2 p-3 ${round ? "sm:max-w-md" : "h-[90vh] w-[92vw] max-w-[92vw] sm:max-w-[92vw]"}`} onKeyDown={onKey}>
        <div className="flex items-center gap-1 pr-8">
          <DialogTitle className="min-w-0 flex-1 truncate text-sm">{cur?.alt}</DialogTitle>
          <DialogDescription className="sr-only">滚轮或双击缩放, 放大后拖动查看, 左右键翻页, Esc 关闭</DialogDescription>
          {images.length > 1 && (
            <span className="px-2 text-xs tabular-nums text-sem-text-muted">
              {at + 1} / {images.length}
            </span>
          )}
          {!round && (
            <>
              <Button variant="ghost" size="icon-sm" aria-label="缩小" onClick={() => setV((p) => zoomTo(p, p.s / ZOOM_STEP))}>
                <ZoomOut />
              </Button>
              <span className="w-12 text-center text-xs tabular-nums text-sem-text-muted">{Math.round(v.s * 100)}%</span>
              <Button variant="ghost" size="icon-sm" aria-label="放大" onClick={() => setV((p) => zoomTo(p, p.s * ZOOM_STEP))}>
                <ZoomIn />
              </Button>
              <Button variant="ghost" size="icon-sm" aria-label="复原" onClick={() => setV(FIT)}>
                <RotateCcw />
              </Button>
            </>
          )}
        </div>
        <div
          ref={box}
          className={`relative min-h-0 touch-none overflow-hidden select-none ${round ? "aspect-square w-full" : "flex-1"} ${v.s > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in"}`}
          onWheel={(e: WheelEvent) => setV((p) => zoomTo(p, p.s * (e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP), ...focus(e.clientX, e.clientY)))}
          onDoubleClick={(e) => setV((p) => doubleTap(p, ...focus(e.clientX, e.clientY)))}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={() => (drag.current = null)}
          onPointerCancel={() => (drag.current = null)}
          onClick={blank}
        >
          {cur?.src ? (
            <img
              src={cur.src}
              alt={cur.alt}
              draggable={false}
              className={`absolute inset-0 m-auto max-h-full max-w-full object-contain ${round ? "rounded-full" : ""}`}
              style={{ transform: `translate(${v.x}px, ${v.y}px) scale(${v.s})` }}
            />
          ) : (
            <p className="absolute inset-0 m-auto h-fit text-center text-sm text-sem-text-muted">{cur?.src === null ? gone : "加载中…"}</p>
          )}
          {at > 0 && (
            <Button variant="secondary" size="icon" aria-label="上一张" className="absolute top-1/2 left-2 -translate-y-1/2 rounded-full" {...stop} onClick={() => flip(-1)}>
              <ChevronLeft />
            </Button>
          )}
          {at < images.length - 1 && (
            <Button variant="secondary" size="icon" aria-label="下一张" className="absolute top-1/2 right-2 -translate-y-1/2 rounded-full" {...stop} onClick={() => flip(1)}>
              <ChevronRight />
            </Button>
          )}
        </div>
        {actions.length > 0 && (
          <div className="flex justify-center gap-2 pt-1" data-kit="image-viewer-actions">
            {actions.map((a) => (
              <Button key={a.label} variant="outline" size="sm" onClick={() => a.onSelect(at)}>
                {a.icon}
                {a.label}
              </Button>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
