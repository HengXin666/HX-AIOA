// 表情反应 (#999 片2): 接上真接口与推送; 逻辑在 react-model.ts
import { useSyncExternalStore } from "react";
import { api, currentUser } from "./auth";
import { link } from "./link";
import { REACT_WIRE, ReactionStore, type Reaction } from "./react-model";

export const reactions = new ReactionStore({
  call: (seq, emoji, on) =>
    on
      ? api(REACT_WIRE.path(seq), { method: "PUT", body: JSON.stringify({ emoji }) })
      : api(`${REACT_WIRE.path(seq)}?emoji=${encodeURIComponent(emoji)}`, { method: "DELETE" }),
  me: () => {
    const u = currentUser();
    return u ? { id: u.id, name: u.display || u.name } : undefined;
  },
});

link.frames.on((f) => void reactions.onFrame(f));

// 这条消息此刻的反应; 本地点了或推送到了会重画
export function useReactions(seq: number, own: unknown): Reaction[] {
  useSyncExternalStore(reactions.subscribe, reactions.snapshot);
  return reactions.of(seq, own);
}
