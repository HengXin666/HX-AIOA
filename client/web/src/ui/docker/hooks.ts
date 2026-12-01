import { useCallback, useEffect, useState } from "react";
import type { DkList } from "../../term/docker";
import type { DkView } from "./source";

// 页面在看且连着时定时刷新列表 (状态, 运行时长会变)
const POLL_MS = 10_000;

export function useDkList(view: DkView | null) {
  const [data, setData] = useState<DkList | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const live = view?.status === "live";
  const dk = view?.dk;
  const load = useCallback(async () => {
    if (!dk) return;
    setBusy(true);
    try {
      setData(await dk.list());
      setErr("");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [dk]);
  useEffect(() => {
    if (!live) return;
    void load();
    const t = window.setInterval(() => document.visibilityState === "visible" && void load(), POLL_MS);
    return () => window.clearInterval(t);
  }, [live, load]);
  // 换了主机: 旧数据不留
  useEffect(() => setData(null), [dk]);
  return { data, busy, err, load, live };
}
