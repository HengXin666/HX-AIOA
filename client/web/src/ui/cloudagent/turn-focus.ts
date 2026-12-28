import { TURN_FOCUS_PAGES, turnFocus } from "@hx-aioa/protocol";
import { useEffect, useRef, type RefObject } from "react";
import { FLASH_MS } from "../kit/flow-parts";
import type { CaRow } from "./chatRows";

/**
 * 回合卡 看对话 (#2120 一): 嵌窗读到消息后滚到这一回合送进网关的那句并亮一下; 不在已加载的页里就往前翻 (最多 TURN_FOCUS_PAGES 页)。
 * 只定一次, 之后照常 (用户往下滚到底再跟新消息); at 没给 (从右栏 和它对话 进来) 什么都不做。
 */
export function useTurnFocus(at: number | undefined, rows: readonly CaRow[], more: boolean, older: () => Promise<unknown> | undefined, stick: RefObject<boolean>): void {
  const done = useRef(at === undefined);
  const pages = useRef(0);
  useEffect(() => {
    if (done.current || at === undefined || !rows.length) return;
    const f = turnFocus(rows, at, more);
    if (f.kind === "older" && pages.current < TURN_FOCUS_PAGES) {
      if (older()) pages.current++;
      return;
    }
    done.current = true;
    const el = f.kind === "row" ? document.getElementById(`ca-${f.id}`) : null;
    if (!el) return;
    stick.current = false;
    el.scrollIntoView({ block: "start" });
    el.setAttribute("data-flash", "");
    setTimeout(() => el.removeAttribute("data-flash"), FLASH_MS);
  });
}
