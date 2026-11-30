import { useEffect, useLayoutEffect, useRef } from "react";

// 停靠在输入框上方的审批卡 / 计划卡共用: 快捷键与贴底
// 贴底判定的余量 (px)
const BOTTOM_SLACK = 80;
// 焦点在这些浮层里时按键归浮层
const FLOATING = '[role="menu"],[role="listbox"],[role="dialog"]:not([data-slot="perm-card"])';

const editable = (el: EventTarget | null): el is HTMLElement => el instanceof HTMLElement && (el.tagName === "TEXTAREA" || el.tagName === "INPUT" || el.isContentEditable);

/** 卡片快捷键: Enter / Shift+Enter / Esc; 焦点在有字的输入框 (那是要排队的话) 或单行输入框里时不抢 */
export function useCardKeys(busy: boolean, on: { enter?: () => void; shiftEnter?: () => void; esc?: () => void }): void {
  const ref = useRef(on);
  ref.current = on;
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (busy || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
      const t = e.target;
      if (editable(t) && (t.tagName === "INPUT" || (t as HTMLTextAreaElement).value?.trim())) return;
      // 弹层 (@ / 命令候选, 菜单) 打开时 Enter / Esc 归弹层
      if (editable(t) && t.getAttribute("aria-expanded") === "true") return;
      if (t instanceof HTMLElement && t.closest(FLOATING)) return;
      const f = e.key === "Enter" ? (e.shiftKey ? ref.current.shiftEnter : ref.current.enter) : e.key === "Escape" ? ref.current.esc : undefined;
      if (!f) return;
      e.preventDefault();
      e.stopPropagation();
      f();
    };
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, [busy]);
}

/** 卡片停靠在输入框上方会把会话区挤矮: 出现 / 长高时, 原本贴着底部就继续贴底, 不盖住最新的消息与工具 */
export function useKeepBottom(ref: React.RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const el = ref.current;
    const log = el?.closest('[data-slot="conversation"]')?.querySelector<HTMLElement>('[role="log"]');
    if (!el || !log) return;
    let h = 0;
    const pin = () => {
      const grow = el.offsetHeight - h;
      h = el.offsetHeight;
      if (grow > 0 && log.scrollHeight - log.scrollTop - log.clientHeight <= grow + BOTTOM_SLACK) log.scrollTop = log.scrollHeight;
    };
    pin();
    const ro = new ResizeObserver(pin);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
}
