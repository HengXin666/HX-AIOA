import { TURN_CONV_FLASH_MS, TURN_CONV_GONE, type CloudAgentProject } from "@hx-aioa/protocol";
import { useEffect, useRef, useState } from "react";

// 从回合卡 打开对话 进来 (#2153, 地址 .../<会话>/m/<消息id>): 要定位的会话与消息; n 每次跳转加一, 同一条再点也再闪一次
export type ConvFocus = { project: string; mid: string; n: number };

/**
 * 滚到这一回合的第一条并高亮 2 秒 (同群里跳到一条的 data-flash); 会话已不在 (重置 / 换了账号) 时
 * 列表会自己选它现在的对话, 这里只给提示 TURN_CONV_GONE。返回要显示的提示, 没有为空。
 */
export function useConvFocus(focus: ConvFocus | null | undefined, projects: readonly CloudAgentProject[] | null, session: string, count: number): string {
  const [gone, setGone] = useState("");
  const done = useRef(0);
  useEffect(() => {
    if (!focus || !projects) return;
    setGone(projects.some((p) => p.id === focus.project) ? "" : TURN_CONV_GONE);
  }, [focus?.n, projects]);
  useEffect(() => {
    if (!focus || done.current === focus.n || session !== focus.project) return;
    const el = document.getElementById(`ca-${focus.mid}`);
    if (!el) return;
    done.current = focus.n;
    el.scrollIntoView({ block: "center" });
    el.setAttribute("data-flash", "");
    setTimeout(() => el.removeAttribute("data-flash"), TURN_CONV_FLASH_MS);
  }, [focus?.n, session, count]);
  return gone;
}
