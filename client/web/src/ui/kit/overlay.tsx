import { Button } from "@hx/ui/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@hx/ui/ui/dialog";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@hx/ui/ui/sheet";
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { hxRegion } from "../../core/constants";

// 弹窗与抽屉 (#535 #536, docs/design/ui-spec/patterns/overlay-nav.md): 全站唯一的叠加层, 与安卓 KitOverlay 同参数。
// 关闭一律四条路 (右上 X, 点遮罩, Esc, 底部 取消); xOnly 只给误触代价高的流程 (#534 接入 Agent), 只剩 X。
export type KitOverlayKind = "dialog" | "drawer";
// desk 是临时编辑台 (#741): 固定的大工作面, 选项与列表摊开不挤; 由小尺寸换过去时 "刷" 一下放大
export type KitOverlaySize = "sm" | "md" | "lg" | "desk" | "full";
export type KitOverlayAction = { label: string; onClick?: () => void; disabled?: boolean; danger?: boolean };

const DIALOG_W: Record<KitOverlaySize, string> = { sm: "sm:max-w-sm", md: "sm:max-w-lg", lg: "sm:max-w-2xl", desk: "h-[min(88vh,56rem)] w-[min(92vw,72rem)] max-w-[min(92vw,72rem)] sm:max-w-[min(92vw,72rem)]", full: "h-[90vh] w-[92vw] max-w-[92vw] sm:max-w-[92vw]" };
const DRAWER_W: Record<KitOverlaySize, string> = { sm: "w-[320px] max-w-full sm:max-w-[320px]", md: "w-[28rem] max-w-full sm:max-w-[28rem]", lg: "w-[44rem] max-w-full sm:max-w-[44rem]", desk: "w-[min(92vw,60rem)] sm:max-w-none", full: "w-[min(92vw,1100px)] sm:max-w-none" };
const CANCEL = "取消";
const EDGE_PX = 16;
// 换尺寸的放大: 短, 末尾略冲过一点再落定; 只动 transform
const GROW_MS = 220;
const GROW_EASE = "cubic-bezier(0.2, 0.9, 0.25, 1.08)";
const REDUCED = "(prefers-reduced-motion: reduce)";
type Box = { size: KitOverlaySize; w: number; h: number; cy: number };

// 从旧框缩放到新框 (FLIP): 横向都居中, 纵向按新框将落定的位置算, 不等定位状态回写; 减弱动效直接是终态
function grow(el: HTMLElement, from: Box, to: Box) {
  const done = () => void (el.style.transition = "");
  if (!to.w || !to.h || window.matchMedia(REDUCED).matches) return void requestAnimationFrame(() => requestAnimationFrame(done));
  const a = el.animate([{ transform: `translateY(${from.cy - to.cy}px) scale(${from.w / to.w}, ${from.h / to.h})` }, { transform: "none" }], { duration: GROW_MS, easing: GROW_EASE });
  a.onfinish = a.oncancel = done;
}
const block = (e: Event) => e.preventDefault();
const focusSelf = (e: Event) => {
  e.preventDefault();
  (e.currentTarget as HTMLElement | null)?.focus({ preventScroll: true });
};

// 对话框打开时居中, 之后顶边不动, 内容变高只往下长 (#572: 点了选项多出复制框时, 鼠标下的东西不被换掉); 放不下才往上让; 换尺寸时重新居中并放大过去
function useTopLock(open: boolean, size: KitOverlaySize): { ref: (el: HTMLDivElement | null) => void; style?: CSSProperties } {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [top, setTop] = useState<number | null>(null);
  const box = useRef<Box | null>(null);
  useLayoutEffect(() => {
    if (!open || !el) {
      box.current = null;
      return setTop(null);
    }
    let anchor: number | null = null;
    const place = () => {
      const from = box.current && box.current.size !== size ? box.current : null;
      // 弹窗自带的过渡会让宽, 高, 位置慢慢挪 (布局动画); 换尺寸时先停掉直接到新框, 放大只靠 transform, 结束再还原
      if (from) el.style.transition = "none";
      const vh = window.innerHeight;
      const h = el.offsetHeight;
      anchor ??= Math.max(EDGE_PX, (vh - h) / 2);
      const t = Math.max(EDGE_PX, Math.min(anchor, vh - h - EDGE_PX));
      setTop(t);
      const next = { size, w: el.offsetWidth, h, cy: t + h / 2 };
      if (from) grow(el, from, next);
      box.current = next;
    };
    const resize = () => {
      anchor = null;
      place();
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    window.addEventListener("resize", resize);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", resize);
    };
  }, [open, el, size]);
  return { ref: setEl, style: top === null ? undefined : { top, translate: "-50% 0" } };
}

export type KitOverlayProps = {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  kind?: KitOverlayKind;
  size?: KitOverlaySize;
  /** 主按钮: 底部右侧, 左边自动带 取消; 给了 onSubmit 时它是表单的提交键 */
  action?: KitOverlayAction;
  /** 底部要的不是 取消 + 主按钮时才自己给 (与 action 二选一) */
  footer?: ReactNode;
  onSubmit?: () => void;
  /** 只能点右上 X 关 (#534): 遮罩, Esc, 取消都不关 */
  xOnly?: boolean;
  /** 打开时焦点给弹层本身, 不落到第一个控件上 (#572): 第一个控件是 tab 或选项时, 免得一打开就带焦点框; 键盘 Tab 照常进到控件里 */
  focusBody?: boolean;
  /** 内容区的排法 (滚动, 限高), 不放宽度 */
  bodyClass?: string;
  testId?: string;
  children?: ReactNode;
};

function Foot({ action, footer, onClose, submit, xOnly, drawer }: { action?: KitOverlayAction; footer?: ReactNode; onClose: () => void; submit: boolean; xOnly?: boolean; drawer: boolean }) {
  const body = footer ?? (action && (
    <>
      {!xOnly && (
        <Button type="button" variant="ghost" onClick={onClose}>
          {CANCEL}
        </Button>
      )}
      <Button type={submit ? "submit" : "button"} variant={action.danger ? "destructive" : "default"} disabled={action.disabled} onClick={submit ? undefined : action.onClick}>
        {action.label}
      </Button>
    </>
  ));
  if (!body) return null;
  return drawer ? <SheetFooter className="flex-row justify-end">{body}</SheetFooter> : <DialogFooter>{body}</DialogFooter>;
}

export function KitOverlay({ open, onClose, title, description, kind = "dialog", size = "md", action, footer, onSubmit, xOnly, focusBody, bodyClass = "", testId, children }: KitOverlayProps) {
  const drawer = kind === "drawer";
  const submit = !!onSubmit;
  const lock = useTopLock(open && !drawer, size);
  const keep = { ...(xOnly ? { onInteractOutside: block, onPointerDownOutside: block, onEscapeKeyDown: block } : {}), ...(focusBody ? { onOpenAutoFocus: focusSelf } : {}) };
  const desc = description ? {} : { "aria-describedby": undefined };
  const inner = (
    <>
      {/* 内容区自己滚 (#1735): 对话框限高 90vh, 列表长了在这里滚, 不溢出弹窗; -m-1 p-1 给焦点环留出被裁的那圈, 占位不变 */}
      <div className={`flex min-h-0 flex-col gap-3 overflow-y-auto ${drawer ? "flex-1 px-4" : "-m-1 p-1"} ${bodyClass}`}>{children}</div>
      <Foot action={action} footer={footer} onClose={onClose} submit={submit} xOnly={xOnly} drawer={drawer} />
    </>
  );
  const content = submit ? (
    <form
      className="contents"
      onSubmit={(e) => {
        e.preventDefault();
        if (!action?.disabled) onSubmit();
      }}
    >
      {inner}
    </form>
  ) : (
    inner
  );
  const change = (v: boolean) => !v && onClose();
  if (drawer)
    return (
      <Sheet open={open} onOpenChange={change}>
        <SheetContent side="right" className={`flex flex-col gap-0 ${DRAWER_W[size]}`} data-testid={testId} {...keep} {...desc} {...hxRegion("dialog")}>
          <SheetHeader>
            <SheetTitle>{title}</SheetTitle>
            {description && <SheetDescription>{description}</SheetDescription>}
          </SheetHeader>
          {content}
        </SheetContent>
      </Sheet>
    );
  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent ref={lock.ref} style={lock.style} className={`flex max-h-[90vh] flex-col ${DIALOG_W[size]}`} data-testid={testId} {...keep} {...desc} {...hxRegion("dialog")}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {content}
      </DialogContent>
    </Dialog>
  );
}
