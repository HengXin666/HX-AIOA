import { isCloudMediaHubUrl } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@hx/ui/ui/dialog";
import { ExternalLink, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import { type PointerEvent, type WheelEvent, useRef, useState } from "react";
import { toast } from "sonner";
import { MEDIA_GONE, openHubMedia, useMediaSrc } from "../../core/hubmedia";
import { doubleTap, FIT, type View, ZOOM_STEP, zoomTo } from "./zoom";

// 云 Agent 图片查看器 (对照安卓 CaImageViewer): 滚轮 / 按钮缩放, 双击放大或复原, 放大后拖动平移, Esc 或点外面关闭。
// HX-UI 与 Kit 里没有通用查看器, 先放插件内

export function ImageViewer({ url, name, onClose }: { url: string; name: string; onClose: () => void }) {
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
  const open = () => (isCloudMediaHubUrl(url) ? void openHubMedia(url).catch((err: Error) => toast.error(err.message)) : void window.open(url, "_blank", "noopener"));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex h-[90vh] w-[92vw] max-w-[92vw] flex-col gap-2 p-3 sm:max-w-[92vw]">
        <div className="flex items-center gap-1 pr-8">
          <DialogTitle className="min-w-0 flex-1 truncate text-sm">{name}</DialogTitle>
          <DialogDescription className="sr-only">滚轮或双击缩放, 放大后拖动查看</DialogDescription>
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
          <Button variant="ghost" size="icon-sm" aria-label="新标签页打开" onClick={open}>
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
        </div>
      </DialogContent>
    </Dialog>
  );
}
