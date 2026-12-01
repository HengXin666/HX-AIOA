import { DK_PROBE_MIN } from "@hx-aioa/protocol";
import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import { useResources } from "../../app/hooks";
import type { DkClient } from "../../term/docker";
import { dockerHosts } from "../../term/dk-hosts";
import type { TermStatus } from "../../term/session";
import { termTabs } from "../../term/tabs";

// Docker 页 (#206) 取数的口子: 页面只认这几样, 真实实现走 term/dk-hosts, ?dkmock 换成假数据截图
export type DkHost = { subject: string; name: string; old: boolean };
export type DkApi = Pick<DkClient, "list" | "action" | "inspect" | "compose" | "logs">;
export type DkView = { status: TermStatus; reason: string; dk: DkApi };
export type DkSource = {
  useHosts: () => DkHost[];
  useConn: (subject: string) => DkView | null;
  // 有票据就开并返回 true; 没有返回 false, 页面先要密码
  open: (subject: string) => boolean;
  ticket: (subject: string, password: string) => Promise<void>;
};

function useRealHosts(): DkHost[] {
  const res = useResources();
  return useMemo(
    () => res.hosts.filter((h) => h.info.shell && h.online !== false).map((h) => ({ subject: h.subject, name: h.info.hostname ?? h.subject, old: (h.info.pv ?? 0) < DK_PROBE_MIN })),
    [res.hosts],
  );
}

function useRealConn(subject: string): DkView | null {
  useEffect(() => dockerHosts.attach(), []);
  useSyncExternalStore((fn) => dockerHosts.changed.on(fn), dockerHosts.version);
  const c = subject ? dockerHosts.get(subject) : undefined;
  return c ? { status: c.session.status, reason: c.session.reason, dk: c.dk } : null;
}

export const REAL_SOURCE: DkSource = {
  useHosts: useRealHosts,
  useConn: useRealConn,
  open: (s) => dockerHosts.open(s),
  ticket: (s, pw) => termTabs.ticket(s, pw),
};

export const DkSourceCtx = createContext<DkSource>(REAL_SOURCE);
export const useDkSource = () => useContext(DkSourceCtx);
