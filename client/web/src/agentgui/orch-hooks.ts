import type { AgOrchList } from "@hx-aioa/protocol";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import type { HostConn } from "./conn";
import { childrenOf, ORCH_ACTIVE, type OrchChild } from "./orch";
import type { SessionInfo } from "./types";

// 编排 (#192) 的数据: 会话表 (info.parent, 实时状态, 探针推) + hx orch/list (结果, 已停止 / 出错, 可派的 Agent); 会话表里子会话变了就重取 orch/list (#1169)
// 子任务结果 (orchKid) 不随会话表推: 有子 Agent 还在跑且页面可见时才兜底慢取
const ORCH_FALLBACK_MS = 30_000;

export type OrchState = {
  // 当前会话是被派出的子会话时: 父会话 id, 父会话 Agent 名, 父会话本身 (还在会话表里时)
  parent?: { sid: string; agent: string; info?: SessionInfo };
  kids: OrchChild[];
  list: AgOrchList | null;
};
const EMPTY: OrchState = { kids: [], list: null };

export function useOrchState(c: HostConn, sessions: readonly SessionInfo[], sid: string, ready: boolean): OrchState {
  const [list, setList] = useState<{ sid: string; list: AgOrchList } | null>(null);
  const me = sessions.find((s) => s.id === sid);
  const local = sessions.filter((s) => s.parent?.sid === sid);
  // 会话表里子会话的 id 与状态: 变了就重取
  const sig = local.map((s) => `${s.id}:${s.state}:${s.pending}`).join();
  const mine = list?.sid === sid ? list.list : null;
  const active = local.some((s) => s.state === "running" || s.state === "starting" || s.state === "waiting") || (mine?.children ?? []).some((k) => ORCH_ACTIVE.has(k.status));
  const want = ready && (local.length > 0 || Boolean(me?.parent));
  useEffect(() => {
    if (!want) return;
    let dead = false;
    const pull = () =>
      c
        .hx<AgOrchList>("orch/list", { sid })
        .then((r) => !dead && setList({ sid, list: r }))
        // 旧探针没有 orch/list: 只用会话表
        .catch(() => undefined);
    void pull();
    let timer = 0;
    const poll = () => {
      if (document.visibilityState === "visible") void pull();
      arm();
    };
    const arm = () => void (timer = window.setTimeout(poll, ORCH_FALLBACK_MS));
    if (active) arm();
    return () => {
      dead = true;
      window.clearTimeout(timer);
    };
  }, [c, sid, want, active, sig]);
  return useMemo(() => {
    const p = me?.parent ?? mine?.parent;
    const kids = childrenOf(sessions, sid, mine);
    if (!p && !kids.length) return EMPTY;
    return { kids, list: mine, ...(p ? { parent: { ...p, info: sessions.find((s) => s.id === p.sid) } } : {}) };
  }, [sessions, sid, mine, me?.parent]);
}

export const OrchCtx = createContext<OrchState>(EMPTY);
export const useOrch = (): OrchState => useContext(OrchCtx);
