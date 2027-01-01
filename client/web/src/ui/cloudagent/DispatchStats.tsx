import { DISPATCH_STATS_COLUMNS, DISPATCH_STATS_TITLE, HANDOFF_REPORT_TITLE, PATH_DISPATCH_STATS, ctxWorkOf, dispatchDoneText, dispatchQueuedText, dispatchRunningOf, dispatchStatsAsOf, navHref, quantDescription, type RoomDispatchStats, type DispatchStatsRoom, type PresenceEntry } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { ChartNoAxesColumn, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../../core/auth";
import { link } from "../../core/link";
import { NavLink } from "../../app/nav-link";
import { presence } from "../../core/presence";
import { KitError, KitLoading, KitOverlay, KitQuiet, KitTable } from "../kit";
import { msgOf } from "./errors";
import { HandoffReportDialog } from "./HandoffReport";

// 按群调度统计 (#1159): 打开, 回到前台, 点刷新各读一次 GET /dispatch/stats (服务端切点 dispatch.stats.read 现算); 不设定时器
// 页脚 "交接报告" 进十四天交接量化报告 (#2540)
// 开着时 "在跑" 跟着已有的群在线状态推送 (typing 的工作状态) 在本地变, 推送没提到的群保持打开时的数
const EMPTY = "近 3 天群里没有 @ 网关 Agent 派的活。";
const working = (e: { id: string; work?: unknown }) => ctxWorkOf(e as PresenceEntry, Date.now()).state === "working";

function useDispatchStats(open: boolean) {
  const [data, setData] = useState<RoomDispatchStats | null>(null);
  const [fail, setFail] = useState("");
  const [busy, setBusy] = useState<Record<string, number>>({});
  const seen = useRef(new Set<string>());
  const load = () =>
    void api<RoomDispatchStats>(PATH_DISPATCH_STATS).then(
      (d) => {
        seen.current.clear();
        setBusy({});
        setFail("");
        setData(d);
      },
      (e) => setFail(msgOf(e)),
    );
  useEffect(() => {
    if (!open) return;
    load();
    const recalc = () => setBusy(Object.fromEntries([...seen.current].map((ch) => [ch, dispatchRunningOf(presence.get(ch).typing, working)])));
    const offFrame = link.frames.on((f) => {
      if (f.t !== "presence" || typeof f.channel !== "string") return;
      seen.current.add(f.channel);
      queueMicrotask(recalc);
    });
    const offChanged = presence.changed.on(recalc);
    const back = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", back);
    return () => (offFrame(), offChanged(), document.removeEventListener("visibilitychange", back));
  }, [open]);
  return { data, fail, busy, load };
}

// 完成一格带本群完成率, 各群横着比 (#1736)
const cellOf = (r: DispatchStatsRoom, key: (typeof DISPATCH_STATS_COLUMNS)[number]["key"], busy: Record<string, number>): string => {
  if (key === "done") return dispatchDoneText(r);
  if (key !== "running") return String(r[key]);
  const n = busy[r.room] ?? r.running;
  const q = dispatchQueuedText(r.queued);
  return q ? `${n} · ${q}` : String(n);
};

/** 云 Agent 页的调度统计弹窗: 一行一个群, 群名点了进群。 */
export function DispatchStatsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data, fail, busy, load } = useDispatchStats(open);
  const [report, setReport] = useState(false);
  const rows = (data?.rooms ?? []).map((r) => [
    <Button key={r.room} asChild size="sm" variant="link" className="h-auto p-0">
      <NavLink href={navHref({ to: "chat", channel: r.room })} onNav={onClose}>
        {r.name}
      </NavLink>
    </Button>,
    ...DISPATCH_STATS_COLUMNS.map((c) => cellOf(r, c.key, busy)),
  ]);
  const body = fail && !data ? <KitError title="调度统计取不到" reason={fail} onRetry={load} /> : !data ? <KitLoading rows={4} /> : rows.length ? <KitTable cols={["群", ...DISPATCH_STATS_COLUMNS.map((c) => c.label)]} rows={rows} /> : <KitQuiet>{EMPTY}</KitQuiet>;
  return (
    <>
      <KitOverlay open={open} onClose={onClose} title={DISPATCH_STATS_TITLE} description={data ? quantDescription(dispatchStatsAsOf(data.now), data.quant) : undefined} size="lg"
        footer={
          <>
            <Button variant="outline" onClick={() => setReport(true)}>
              <ChartNoAxesColumn />
              {HANDOFF_REPORT_TITLE}
            </Button>
            <Button variant="outline" onClick={load}>
              <RefreshCw />
              刷新
            </Button>
          </>
        }
      >
        {body}
      </KitOverlay>
      <HandoffReportDialog open={report} onClose={() => setReport(false)} />
    </>
  );
}
