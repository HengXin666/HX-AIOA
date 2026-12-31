import { useEffect, useMemo } from "react";
import { useFeed } from "../../app/hooks";
import type { CollabItem } from "../../core/bell-model";
import { needMe, useNeedMeList } from "../../core/need-me";
import { needMeRows, needMeSig } from "../../core/need-me-model";
import { seen, useSeen } from "../../core/seen";
import { useBell } from "./use-bell";

/** "需要我" 的唯一一份 (#2502): 侧栏芯片, 弹层, 总览计数都数它, 与安卓底栏铃铛同源。 */
export function useNeedMe(): CollabItem[] {
  const local = useBell().collab;
  const snap = useFeed();
  const triage = useSeen();
  const server = useNeedMeList();
  const sig = useMemo(() => needMeSig(Object.values(snap.tasks), snap.layers.need_me ?? [], triage), [snap, triage]);
  useEffect(() => needMe.watch(sig), [sig]);
  return useMemo(() => needMeRows(server, local, (id) => seen.has(id)), [server, local, triage]);
}
