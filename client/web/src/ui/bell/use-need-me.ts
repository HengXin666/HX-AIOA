import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useFeed } from "../../app/hooks";
import type { CollabItem } from "../../core/bell-model";
import { needMe, useNeedMeList } from "../../core/need-me";
import { blockedKeys, needMeRows, needMeSig } from "../../core/need-me-model";
import { presence } from "../../core/presence";
import { seen, useSeen } from "../../core/seen";
import { useBell } from "./use-bell";

/** "需要我" 的唯一一份 (#2502): 侧栏芯片, 弹层, 总览计数都数它, 与安卓底栏铃铛同源。 */
export function useNeedMe(): CollabItem[] {
  const local = useBell().collab;
  const snap = useFeed();
  const triage = useSeen();
  const server = useNeedMeList();
  // 本地 Agent 要人 (回合 blocked) 只在在线状态里先到, 并进签名立即重拉 (#2544 后续)
  const rooms = useSyncExternalStore((fn) => presence.changed.on(fn), presence.rooms);
  const blocked = useMemo(() => blockedKeys(rooms), [rooms]);
  const sig = useMemo(() => needMeSig(Object.values(snap.tasks), snap.layers.need_me ?? [], triage, blocked), [snap, triage, blocked]);
  useEffect(() => needMe.watch(sig), [sig]);
  return useMemo(() => needMeRows(server, local, (id) => seen.has(id)), [server, local, triage]);
}
