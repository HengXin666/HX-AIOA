import type { AgUsageSummary, AgUsageTokens } from "@hx-aioa/protocol";
import { formatTokens } from "@hx/ui/agent";
import { MixChart } from "@hx/ui/data";
import { Button } from "@hx/ui/ui/button";
import { Progress } from "@hx/ui/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@hx/ui/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@hx/ui/ui/toggle-group";
import { RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useConn } from "../../../agentgui/hooks";
import { ClientIcon } from "./ClientIcon";

// 用量页 (#183), 版式照 magpie 自己的 Usage 页: 时间段 + 右上标价合计, 各订阅余量卡, 四格读数 (tokens / 缓存读取 / 思考 / 调用), 柱状走势, 再是按客户端 / 模型的明细
// 数据只读, 不落库: 每次经探针 hx usage/summary 现读本机 magpie
const PERIODS = [
  { v: "today", label: "今天" },
  { v: "week", label: "7 天" },
  { v: "month", label: "30 天" },
  { v: "all", label: "全部" },
] as const;
const usd = (n: number) => `$${n.toFixed(2)}`;
const hitRate = (t: AgUsageTokens) => (t.input + t.cacheRead > 0 ? `${Math.round((t.cacheRead / (t.input + t.cacheRead)) * 100)}%` : "-");

function Cell({ value, label, sub }: { value: string; label: string; sub?: string }) {
  return (
    <div className="min-w-0 px-5 py-4">
      <div className="text-2xl font-semibold tabular-nums">{value}</div>
      <div className="mt-1 text-xs font-medium tracking-wide text-muted-foreground">{label}</div>
      {sub && <div className="mt-1 text-xs text-muted-foreground">{sub}</div>}
    </div>
  );
}

function Quotas({ list }: { list: NonNullable<AgUsageSummary["quotas"]> }) {
  if (!list.length) return null;
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {list.map((a) => {
        const w = a.windows[0];
        return (
          <div key={`${a.provider}/${a.user ?? ""}`} className="rounded-xl border bg-card px-4 py-3">
            <div className="flex items-center gap-2 text-sm font-medium">
              <ClientIcon of={a.provider} className="size-4" />
              <span className="min-w-0 truncate">{a.name}</span>
              {a.user && <span className="ml-auto truncate text-xs font-normal text-muted-foreground">{a.user}</span>}
            </div>
            <div className="mt-2 flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
              <span className="truncate">{[a.plan, w?.name].filter(Boolean).join(" · ") || "余量"}</span>
              <span className="text-base font-semibold text-foreground tabular-nums">{w?.display ?? "-"}</span>
            </div>
            {w && <Progress value={100 - w.used} className="mt-2 h-1" aria-label={`${a.name} 剩余`} />}
          </div>
        );
      })}
    </div>
  );
}

function Rows({ title, rows, icon }: { title: string; rows: (AgUsageTokens & { id: string })[]; icon?: boolean }) {
  if (!rows.length) return null;
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-medium">{title}</h3>
      <div className="overflow-hidden rounded-xl border">
        <Table className="text-[13px]">
          <TableHeader>
            <TableRow>
              <TableHead>名称</TableHead>
              <TableHead className="text-right">调用</TableHead>
              <TableHead className="text-right">Tokens</TableHead>
              <TableHead className="text-right">缓存命中</TableHead>
              <TableHead className="text-right">输出</TableHead>
              <TableHead className="text-right">标价</TableHead>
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
                <TableCell className="text-right tabular-nums">{formatTokens(r.input + r.output)}</TableCell>
                <TableCell className="text-right tabular-nums">{hitRate(r)}</TableCell>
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
  const [period, setPeriod] = useState<string>("month");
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
  const chart = s?.series.map((r) => ({ t: r.label, tokens: r.input + r.output, output: r.output, calls: r.calls })) ?? [];
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 px-4 py-5">
        <div className="flex flex-wrap items-center gap-2">
          <ToggleGroup type="single" variant="outline" size="sm" value={period} onValueChange={(v) => v && setPeriod(v)}>
            {PERIODS.map((p) => (
              <ToggleGroupItem key={p.v} value={p.v}>
                {p.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <Button size="icon-sm" variant="ghost" aria-label="刷新" disabled={loading || !ready} onClick={load}>
            <RefreshCw className={loading ? "animate-spin" : undefined} />
          </Button>
          {s && (
            <span className="ml-auto text-sm text-muted-foreground">
              <span className="text-xl font-semibold text-foreground tabular-nums">≈{usd(s.cost)}</span> 按标价
            </span>
          )}
        </div>
        {!ready && <p className="text-sm text-muted-foreground">连上主机后显示用量</p>}
        {err && <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">{err}</p>}
        {s && (
          <>
            <Quotas list={s.quotas ?? []} />
            <div className="grid grid-cols-2 divide-x divide-y rounded-xl border bg-card md:grid-cols-4 md:divide-y-0">
              <Cell value={formatTokens(s.input + s.output)} label="Tokens" sub={`${formatTokens(s.input)} 输入 · ${formatTokens(s.output)} 输出`} />
              <Cell value={formatTokens(s.cacheRead)} label="缓存读取" sub={`命中率 ${hitRate(s)}`} />
              <Cell value={formatTokens(s.reasoning)} label="思考" sub="含在输出里" />
              <Cell value={s.calls.toLocaleString("zh-CN")} label="调用" sub={s.errors ? `失败 ${s.errors}` : `${s.sessions} 个会话`} />
            </div>
            {chart.length > 1 && (
              <div className="rounded-xl border bg-card p-4">
                <MixChart
                  data={chart}
                  x="t"
                  height={200}
                  highlightLast
                  totalFormatter={formatTokens}
                  leftFormatter={formatTokens}
                  series={[
                    { key: "tokens", label: "Tokens", style: "bar" },
                    { key: "calls", label: "调用", style: "line", axis: "right" },
                  ]}
                />
              </div>
            )}
            <Rows title="按客户端" rows={s.agents} icon />
            <Rows title="按模型" rows={s.models} />
          </>
        )}
      </div>
    </div>
  );
}
