import { PATH_RECEIPT_STATS, RECEIPT_STATS_COLUMNS, RECEIPT_STATS_TITLE, dispatchStatsAsOf, navHref, receiptListenersText, receiptSavedText, receiptTotals, type ReceiptAgentStats, type ReceiptStats } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../../core/auth";
import { NavLink } from "../../app/nav-link";
import { KitError, KitLoading, KitOverlay, KitQuiet, KitTable } from "../kit";
import { msgOf } from "./errors";

// 回执监听 (#1209): 打开, 回到前台, 点刷新各读一次 GET /receipts/stats (服务端切点 receipt.stats.read 现算); 不设定时器
const EMPTY = "近 3 天没有应回执的桥接回合, 也没有挂着的订阅。";
const NOTE = "桥接回合落定时, 服务端已 @ 回起回合的人; 下面是谁在听这些 Agent, 应回执的回合 (回执上线后落定, 回执自己引起的不算) 收了多少回执, 省下多少挂着订阅干等的时间。";

function useReceiptStats(open: boolean) {
  const [data, setData] = useState<ReceiptStats | null>(null);
  const [fail, setFail] = useState("");
  const load = () =>
    void api<ReceiptStats>(PATH_RECEIPT_STATS).then(
      (d) => (setFail(""), setData(d)),
      (e) => setFail(msgOf(e)),
    );
  useEffect(() => {
    if (!open) return;
    load();
    const back = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [open]);
  return { data, fail, load };
}

const cellOf = (a: ReceiptAgentStats, key: (typeof RECEIPT_STATS_COLUMNS)[number]["key"]): string => (key === "listeners" ? receiptListenersText(a.listeners) : key === "savedMs" ? receiptSavedText(a.savedMs) : key === "receipts" && a.missed.length ? `${a.receipts} (漏 ${a.missed.length})` : String(a[key]));

function totalText(agents: readonly ReceiptAgentStats[]): string {
  const t = receiptTotals(agents);
  return `合计: ${t.listeners} 个在听 · 回执 ${t.receipts} / 应回执 ${t.turns} · 省下等待 ${receiptSavedText(t.savedMs)} · 在线订阅 ${t.live}`;
}

/** 云 Agent 页的回执监听弹窗: 一行一个桥接 Agent, 群名点了进群。 */
export function ReceiptStatsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data, fail, load } = useReceiptStats(open);
  const agents = data?.agents ?? [];
  const rows = agents.map((a) => [
    a.name,
    <Button key={a.agent} asChild size="sm" variant="link" className="h-auto p-0">
      <NavLink href={navHref({ to: "chat", channel: a.room })} onNav={onClose}>
        {a.roomName}
      </NavLink>
    </Button>,
    ...RECEIPT_STATS_COLUMNS.map((c) => cellOf(a, c.key)),
  ]);
  const table = (
    <div className="flex flex-col gap-3">
      <KitQuiet>{NOTE}</KitQuiet>
      <KitTable cols={["Agent", "群", ...RECEIPT_STATS_COLUMNS.map((c) => c.label)]} rows={rows} />
      <KitQuiet>{totalText(agents)}</KitQuiet>
    </div>
  );
  const body = fail && !data ? <KitError title="回执监听取不到" reason={fail} onRetry={load} /> : !data ? <KitLoading rows={4} /> : rows.length ? table : <KitQuiet>{EMPTY}</KitQuiet>;
  return (
    <KitOverlay open={open} onClose={onClose} title={RECEIPT_STATS_TITLE} description={data ? dispatchStatsAsOf(data.now) : undefined} size="lg"
      footer={
        <Button variant="outline" onClick={load}>
          <RefreshCw />
          刷新
        </Button>
      }
    >
      {body}
    </KitOverlay>
  );
}
