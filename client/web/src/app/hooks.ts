import { attentionOf, seen } from "../core/attention";
import { faces } from "../core/faces";
import { useEffect, useState, useSyncExternalStore } from "react";
import { authChanged, currentUser } from "../core/auth";
import { chats } from "../core/chats";
import { BP_MID, BP_WIDE, STORAGE_PANE } from "../core/constants";
import { Emitter } from "../core/emitter";
import { feed } from "../core/feed";
import { link } from "../core/link";
import { presence } from "../core/presence";
import { liveTurns } from "../core/live-turns";
import { resources } from "../core/resources";

export const useChats = () => useSyncExternalStore((fn) => chats.changed.on(fn), chats.snapshot);
export const useLinkState = () => useSyncExternalStore((fn) => link.states.on(fn), () => link.state);
export const useUser = () => useSyncExternalStore((fn) => authChanged.on(fn), currentUser);
export const usePresence = (channel: string) => useSyncExternalStore((fn) => presence.changed.on(fn), () => presence.get(channel));
// 进行中的回合卡 (#22166): 临时帧与刷新时取的整份, 不进聊天缓存
export const useLiveTurns = (channel: string) => useSyncExternalStore((fn) => liveTurns.changed.on(fn), () => liveTurns.get(channel));
export const useWorkingAgents = () => useSyncExternalStore((fn) => presence.changed.on(fn), presence.working);
export const useFeed = () => useSyncExternalStore((fn) => feed.changed.on(fn), feed.snapshot);
// 需要我: 依赖总览快照, 群已读位置和本机划掉记录, 三者任一变化都重算
export function useAttention() {
  const snap = useFeed();
  useChats();
  useSyncExternalStore((fn) => seen.changed.on(fn), () => seen.version);
  return attentionOf(snap);
}
export const useResources = () => useSyncExternalStore((fn) => resources.changed.on(fn), resources.snapshot);

export type Layout = "wide" | "mid" | "narrow";
const layoutOf = (w: number): Layout => (w >= BP_WIDE ? "wide" : w >= BP_MID ? "mid" : "narrow");

// 只在跨过断点时重渲染, 拖窗口不会每帧触发
export function useLayout(): Layout {
  const [l, setL] = useState(() => layoutOf(window.innerWidth));
  useEffect(() => {
    const qs = [BP_MID, BP_WIDE].map((bp) => matchMedia(`(min-width: ${bp}px)`));
    const on = () => setL(layoutOf(window.innerWidth));
    qs.forEach((q) => q.addEventListener("change", on));
    return () => qs.forEach((q) => q.removeEventListener("change", on));
  }, []);
  return l;
}

// 检查栏开关: 宽屏是右侧一栏 (记住开关), 中屏与手机是抽屉 (每次默认关)
const paneChanged = new Emitter<void>();
let pane = localStorage.getItem(STORAGE_PANE) === "1";
export function setPane(open: boolean): void {
  pane = open;
  localStorage.setItem(STORAGE_PANE, open ? "1" : "0");
  paneChanged.emit();
}
export const usePane = () => useSyncExternalStore((fn) => paneChanged.on(fn), () => pane);

// 页面可见性 (切到别的标签 / 最小化)
export function useVisible(): boolean {
  return useSyncExternalStore(
    (fn) => {
      document.addEventListener("visibilitychange", fn);
      return () => document.removeEventListener("visibilitychange", fn);
    },
    () => document.visibilityState === "visible",
  );
}

// 头像来源变化 (发送者, 成员, 自己的旧版头像)
export const useFaces = () => useSyncExternalStore((fn) => faces.changed.on(fn), () => faces.version);
