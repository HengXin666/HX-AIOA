import { useSyncExternalStore } from "react";
import { Emitter } from "./emitter";

// 输入框草稿 (存本地, 刷新不丢): 群聊输入框写, 会话行读出来标 [草稿] (#527, 规则 7)
export const DRAFT_PREFIX = "aioa.draft.";
export const draftKey = (channel: string, topic?: number): string => DRAFT_PREFIX + channel + (topic ? `.t${topic}` : "");

const changed = new Emitter<void>();
let version = 0;

/** 草稿写进或清掉了 (useDraft 调), 会话行跟着重画。 */
export function draftChanged(): void {
  version++;
  changed.emit();
}

/** 群流里的草稿 (议题里的不算), 没有为空串。 */
export const draftOf = (channel: string): string => (typeof localStorage === "undefined" ? "" : (localStorage.getItem(draftKey(channel)) ?? ""));

/** 订草稿的变化, 返回一个版本号。 */
export const useDrafts = (): number => useSyncExternalStore((fn) => changed.on(fn), () => version);
