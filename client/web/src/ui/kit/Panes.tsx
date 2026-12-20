import { Button } from "@hx/ui/ui/button";
import { ArrowLeft } from "lucide-react";
import { useState, type PointerEvent, type ReactNode } from "react";
import type { Layout } from "../../app/hooks";
import { NavLink } from "../../app/nav-link";

// 可拖宽的列表: 没拖过时宽度随窗口夹在 css 里, 拖过后记本机的像素值, 双击复原
export type PaneResize = { key: string; css: string; min: number; max: number };

function useListWidth(resize?: PaneResize): [string | number | undefined, (e: PointerEvent<HTMLDivElement>) => void, () => void] {
  const [px, setPx] = useState(() => (resize ? Number(localStorage.getItem(resize.key)) || 0 : 0));
  const set = (v: number) => {
    setPx(v);
    if (!resize) return;
    if (v) localStorage.setItem(resize.key, String(v));
    else localStorage.removeItem(resize.key);
  };
  const drag = (e: PointerEvent<HTMLDivElement>) => {
    if (!resize || e.button !== 0) return;
    const pane = e.currentTarget.parentElement;
    if (!pane) return;
    e.preventDefault();
    const left = pane.getBoundingClientRect().left;
    const move = (ev: globalThis.PointerEvent) => set(Math.round(Math.min(resize.max, Math.max(resize.min, ev.clientX - left))));
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.style.removeProperty("cursor");
    };
    document.body.style.cursor = "col-resize";
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  return [px || resize?.css, drag, () => set(0)];
}

// 栏内版式: 电脑左列表右详情 (宽屏可再加检查栏), 手机只显示其一; 对应安卓 "栏根页 + 子页推入"
export function TwoPane({ layout, list, detail, aside, showDetail, listWidth = 340, resize }: { layout: Layout; list: ReactNode; detail: ReactNode; aside?: ReactNode; showDetail: boolean; listWidth?: number; resize?: PaneResize }) {
  const [width, drag, reset] = useListWidth(resize);
  if (layout === "narrow") return <div className="flex h-full min-h-0 w-full flex-col">{showDetail ? detail : list}</div>;
  return (
    <div className="flex h-full min-h-0 w-full">
      <section style={{ width: width ?? listWidth }} className="relative flex shrink-0 flex-col border-r border-sem-border">
        {list}
        {resize && <div role="separator" aria-orientation="vertical" aria-label="拖动调整列表宽度, 双击复原" title="拖动调整宽度, 双击复原" onPointerDown={drag} onDoubleClick={reset} className="absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize transition-colors hover:bg-sem-border" />}
      </section>
      <div className="flex min-w-0 flex-1 flex-col">{detail}</div>
      {aside}
    </div>
  );
}

// 页头: 手机子页带返回; 电脑详情栏的返回只在多层时出现
// back 给站内地址时返回键是链接 (中键新标签页开上一级, #856); 给函数时是回调 (关面板之类不换地址的返回)
export function PageHeader({ title, sub, back, actions }: { title: ReactNode; sub?: ReactNode; back?: string | (() => void); actions?: ReactNode }) {
  return (
    <header className="flex min-h-12 items-center gap-2 border-b border-sem-border px-3 py-2">
      {typeof back === "string" ? (
        <Button size="icon-sm" variant="ghost" aria-label="返回" asChild>
          <NavLink href={back}>
            <ArrowLeft />
          </NavLink>
        </Button>
      ) : back ? (
        <Button size="icon-sm" variant="ghost" aria-label="返回" onClick={back}>
          <ArrowLeft />
        </Button>
      ) : null}
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-base font-semibold text-sem-text">{title}</h2>
        {sub && <p className="truncate text-xs text-sem-text-muted">{sub}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
    </header>
  );
}
