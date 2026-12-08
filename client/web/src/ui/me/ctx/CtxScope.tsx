import type { CtxScopeKind } from "@hx-aioa/protocol";
import { useMemo, useSyncExternalStore } from "react";
import { chats } from "../../../core/chats";
import { useProjects } from "../../../core/projects";
import { scopeOptions, type ScopeOption } from "./ctx-model";

/** 范围四档的选项: 只从下发的项目视图与我的会话里取。 */
export function useScopeOptions(): Record<CtxScopeKind, ScopeOption[]> {
  const { view } = useProjects();
  const snap = useSyncExternalStore((fn) => chats.changed.on(fn), chats.snapshot);
  return useMemo(() => scopeOptions(view, snap.chats), [view, snap]);
}
