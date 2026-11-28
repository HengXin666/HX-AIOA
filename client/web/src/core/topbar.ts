import { useSyncExternalStore } from "react";
import { Emitter } from "./emitter";

// 外壳顶栏的栏级接管: 栏把自己的顶栏内容 portal 进 node (只留一条 48px 顶栏), 可换搜索按钮的动作, 自带连接状态时隐藏 Hub 状态
export type TopBarState = { node: HTMLElement | null; search?: () => void; ownStatus?: boolean };

let state: TopBarState = { node: null };
const changed = new Emitter<void>();

export const topBar = {
  get: (): TopBarState => state,
  set(patch: Partial<TopBarState>): void {
    state = { ...state, ...patch };
    changed.emit();
  },
};

export function useTopBar(): TopBarState {
  return useSyncExternalStore(
    (fn) => changed.on(fn),
    () => state,
  );
}
