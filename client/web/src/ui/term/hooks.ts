import { useEffect, useState, useSyncExternalStore } from "react";
import type { TermSession, TermStatus } from "../../term/session";
import { termTabs } from "../../term/tabs";
import { transfers } from "../../term/transfers";
import { STORAGE_FONT_SIZE, TERM_FONT_SIZE } from "../../term/constants";

export const useTabs = () => useSyncExternalStore((fn) => termTabs.changed.on(fn), termTabs.snapshot);
export const useTransfers = () => useSyncExternalStore((fn) => transfers.changed.on(fn), transfers.snapshot);

// 会话状态: status 与 reason 拼成一个字符串当快照, 变了才重渲染
export function useSession(s: TermSession): { status: TermStatus; live: boolean; reason: string } {
  const key = useSyncExternalStore(
    (fn) => s.changed.on(fn),
    () => `${s.status}\n${s.reason}`,
  );
  const [status, reason] = key.split("\n") as [TermStatus, string];
  return { status, live: status === "live", reason };
}

const clampFont = (n: number) => Math.min(TERM_FONT_SIZE.max, Math.max(TERM_FONT_SIZE.min, Math.round(n)));
export function useFontSize(): [number, (n: number) => void] {
  const [size, setSize] = useState(() => clampFont(Number(localStorage.getItem(STORAGE_FONT_SIZE)) || TERM_FONT_SIZE.base));
  useEffect(() => localStorage.setItem(STORAGE_FONT_SIZE, String(size)), [size]);
  return [size, (n) => setSize(clampFont(n))];
}

// 窄屏软键盘: 可视区比布局视口矮时, 用可视区高度排版, 终端不被键盘挡住
export function useVisualHeight(): number | null {
  const [h, setH] = useState<number | null>(null);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const on = () => setH(vv.height < window.innerHeight - 1 ? vv.height : null);
    vv.addEventListener("resize", on);
    vv.addEventListener("scroll", on);
    return () => (vv.removeEventListener("resize", on), vv.removeEventListener("scroll", on));
  }, []);
  return h;
}
