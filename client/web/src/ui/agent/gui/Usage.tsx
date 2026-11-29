import type { AgUsageSummary, AgUsageTokens } from "@hx-aioa/protocol";
import { formatTokens } from "@hx/ui/agent";
import { StatTile } from "@hx/ui/data";
import { Button } from "@hx/ui/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@hx/ui/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@hx/ui/ui/toggle-group";
import { Activity, ArrowDownToLine, ArrowUpFromLine, CircleDollarSign, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useConn } from "../../../agentgui/hooks";
import { ClientIcon } from "./ClientIcon";

// 用量页 (#183): 本机 magpie 网关记下的每次模型调用, 按客户端 / 模型汇总. 数据只读, 经探针 hx usage/summary 取
const PERIODS = [
  { v: "today", label: "今天" },
  { v: "week", label: "近 7 天" },
  { v: "month", label: "近 30 天" },
  { v: "all", label: "全部" },
] as const;
const usd = (n: number) => `$${n.toFixed(n < 10 ? 3 : 2)}`;
const hit = (t: AgUsageTokens) => (t.input + t.cacheRead > 0 ? `${Math.round((t.cacheRead / (t.input + t.cacheRead)) * 100)}%` : "-");

function Rows({ title, rows, icon }: { title: string; rows: (AgUsageTokens & { id: string })[]; icon?: boolean }) {
  if (!rows.length) return null;
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">{title}</h3>
      <div className="overflow-hidden rounded-lg border">
        <Table className="text-[13px]">
          <TableHeader>
            <TableRow>
              <TableHead>名称</TableHead>
              <TableHead className="text-right">调用</TableHead>
              <TableHead className="text-right">输入</TableHead>
              <TableHead className="text-right">缓存命中</TableHead>
              <TableHead className="text-right">输出</TableHead>
              <TableHead className="text-right">费用</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="max-w-72 truncate" title={r.id}>
                  <span className="flex items-center gap-2">
                    {icon && <ClientIcon of={r.id} className="size-4" />}
                    {r.id}
                  </span>
                </TableCell>
                <TableCell className="text-right tabular-nums">{r.calls}</TableCell>
                <TableCell className="text-right tabular-nums">{formatTokens(r.input + r.cacheRead)}</TableCell>
                <TableCell className="text-right tabular-nums">{hit(r)}</TableCell>
                <TableCell className="text-right tabular-nums">{formatTokens(r.output)}</TableCell>
                <TableCell className="text-right tabular-nums">{usd(r.cost)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </section>
  );
}

export function UsagePage({ host }: { host: string }) {
  const c = useConn(host);
  const [period, setPeriod] = useState<string>("today");
  const [data, setData] = useState<AgUsageSummary | null>(null);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);
  const ready = c.state === "ready";
  const load = useCallback(() => {
    if (!ready) return;
    setLoading(true);
    c.c
      .hx<AgUsageSummary>("usage/summary", { period })
      .then((r) => (setData(r), setErr(r.source ? "" : (r.err ?? "没有用量数据"))))
      .catch((e: Error) => setErr(/未知方法/.test(e.message) ? "这台主机的探针版本旧, 没有用量; 在主机上重新运行安装命令更新探针后可用。" : e.message))
      .finally(() => setLoading(false));
  }, [c.c, ready, period]);
  useEffect(load, [load]);
  const s = data?.source ? data : null;
  const series = (k: (t: AgUsageTokens) => number) => s?.series.map(k);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 px-4 py-5">
        <div className="flex flex-wrap items-center gap-2">
          <ToggleGroup type="single" variant="outline" size="sm" value={period} onValueChange={(v) => v && setPeriod(v)}>
            {PERIODS.map((p) => (
              <ToggleGroupItem key={p.v} value={p.v}>
                {p.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <span className="text-xs text-muted-foreground">{s ? `来源 magpie · ${s.sessions} 个会话${s.since ? ` · 自 ${s.since}` : ""}` : ""}</span>
          <Button size="icon-sm" variant="ghost" className="ml-auto" aria-label="刷新" disabled={loading || !ready} onClick={load}>
            <RefreshCw className={loading ? "animate-spin" : undefined} />
          </Button>
        </div>
        {!ready && <p className="text-sm text-muted-foreground">连上主机后显示用量</p>}
        {err && <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">{err}</p>}
        {s && (
          <>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <StatTile icon={<Activity />} label="调用" value={s.calls.toLocaleString("zh-CN")} extra={s.errors ? `失败 ${s.errors}` : undefined} values={series((t) => t.calls)} />
              <StatTile icon={<ArrowUpFromLine />} label="输入 token" value={formatTokens(s.input + s.cacheRead)} extra={`缓存命中 ${hit(s)}`} values={series((t) => t.input + t.cacheRead)} />
              <StatTile icon={<ArrowDownToLine />} label="输出 token" value={formatTokens(s.output)} extra={s.reasoning ? `思考 ${formatTokens(s.reasoning)}` : undefined} values={series((t) => t.output)} />
              <StatTile icon={<CircleDollarSign />} label="费用" value={usd(s.cost)} extra={s.ttftMs ? `首 token ${(s.ttftMs / 1000).toFixed(1)} 秒` : undefined} values={series((t) => t.cost)} />
            </div>
            <Rows title="按客户端" rows={s.agents} icon />
            <Rows title="按模型" rows={s.models} />
          </>
        )}
      </div>
    </div>
  );
}
