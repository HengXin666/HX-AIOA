import { isCloudMediaHubUrl } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@hx/ui/ui/dialog";
import { ChevronLeft, ChevronRight, ExternalLink, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import { type KeyboardEvent, type PointerEvent, type WheelEvent, useRef, useState } from "react";
import { kitToast } from "../kit/feedback";
import { MEDIA_GONE, openHubMedia, useMediaSrc } from "../../core/hubmedia";
import { doubleTap, FIT, type View, ZOOM_STEP, zoomTo } from "./zoom";

// 图片查看器 (对照安卓 CaImageViewer): 滚轮 / 按钮缩放, 双击放大或复原, 放大后拖动平移, Esc 或点外面关闭。
// 给了 pager 时左右键或两侧按钮翻同一会话的图片; url 还没取到时显示加载中

export type Pager = { index: number; total: number; go: (step: -1 | 1) => void };

export function ImageViewer({ url, name, onClose, pager }: { url?: string; name: string; onClose: () => void; pager?: Pager }) {
  const src = useMediaSrc(url);
  const [v, setV] = useState<View>(FIT);
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const focus = (cx: number, cy: number): [number, number] => {
    const r = box.current?.getBoundingClientRect();
    return r ? [cx - r.left - r.width / 2, cy - r.top - r.height / 2] : [0, 0];
  };
  const onWheel = (e: WheelEvent) => setV((p) => zoomTo(p, p.s * (e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP), ...focus(e.clientX, e.clientY)));
  const onDouble = (e: { clientX: number; clientY: number }) => setV((p) => doubleTap(p, ...focus(e.clientX, e.clientY)));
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
  const open = () => url && (isCloudMediaHubUrl(url) ? void openHubMedia(url).catch((err: Error) => kitToast.error(err.message)) : void window.open(url, "_blank", "noopener"));
  const flip = (step: -1 | 1) => {
    if (!pager) return;
    setV(FIT);
    pager.go(step);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowLeft" && pager && pager.index > 0) flip(-1);
    else if (e.key === "ArrowRight" && pager && pager.index < pager.total - 1) flip(1);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex h-[90vh] w-[92vw] max-w-[92vw] flex-col gap-2 p-3 sm:max-w-[92vw]" onKeyDown={onKey}>
        <div className="flex items-center gap-1 pr-8">
          <DialogTitle className="min-w-0 flex-1 truncate text-sm">{name}</DialogTitle>
          {pager && pager.total > 1 && (
            <span className="px-2 text-xs tabular-nums text-muted-foreground">
              {pager.index + 1} / {pager.total}
            </span>
          )}
          <DialogDescription className="sr-only">滚轮或双击缩放, 放大后拖动查看, 左右键翻页</DialogDescription>
          <Button variant="ghost" size="icon-sm" aria-label="缩小" onClick={() => setV((p) => zoomTo(p, p.s / ZOOM_STEP))}>
            <ZoomOut />
          </Button>
          <span className="w-12 text-center text-xs tabular-nums text-muted-foreground">{Math.round(v.s * 100)}%</span>
          <Button variant="ghost" size="icon-sm" aria-label="放大" onClick={() => setV((p) => zoomTo(p, p.s * ZOOM_STEP))}>
            <ZoomIn />
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label="复原" onClick={() => setV(FIT)}>
            <RotateCcw />
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label="新标签页打开" disabled={!url} onClick={open}>
            <ExternalLink />
          </Button>
        </div>
        <div
          ref={box}
          className={`relative min-h-0 flex-1 touch-none overflow-hidden select-none ${v.s > 1 ? "cursor-grab active:cursor-grabbing" : "cursor-zoom-in"}`}
          onWheel={onWheel}
          onDoubleClick={onDouble}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={() => (drag.current = null)}
          onPointerCancel={() => (drag.current = null)}
        >
          {src ? (
            <img
              src={src}
              alt={name}
              draggable={false}
              className="absolute inset-0 m-auto max-h-full max-w-full object-contain"
              style={{ transform: `translate(${v.x}px, ${v.y}px) scale(${v.s})` }}
            />
          ) : (
            <p className="absolute inset-0 m-auto h-fit text-center text-sm text-muted-foreground">{src === false ? MEDIA_GONE : "加载中…"}</p>
          )}
          {pager && pager.index > 0 && (
            <Button variant="secondary" size="icon" aria-label="上一张" className="absolute top-1/2 left-2 -translate-y-1/2 rounded-full" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onClick={() => flip(-1)}>
              <ChevronLeft />
            </Button>
          )}
          {pager && pager.index < pager.total - 1 && (
            <Button variant="secondary" size="icon" aria-label="下一张" className="absolute top-1/2 right-2 -translate-y-1/2 rounded-full" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} onClick={() => flip(1)}>
              <ChevronRight />
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
