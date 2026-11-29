import type { AgUsageSummary, AgUsageTokens } from "@hx-aioa/protocol";
import { formatTokens } from "@hx/ui/agent";
import { Donut, MixChart } from "@hx/ui/data";
import { Button } from "@hx/ui/ui/button";
import { Progress } from "@hx/ui/ui/progress";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@hx/ui/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@hx/ui/ui/toggle-group";
import { RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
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
// 走势图可切的指标 (照 magpie Usage 页的切换)
const METRICS = [
  { v: "tokens", label: "Tokens", get: (t: AgUsageTokens) => t.input + t.output, fmt: formatTokens },
  { v: "output", label: "输出", get: (t: AgUsageTokens) => t.output, fmt: formatTokens },
  { v: "cache", label: "缓存读取", get: (t: AgUsageTokens) => t.cacheRead, fmt: formatTokens },
  { v: "cost", label: "标价", get: (t: AgUsageTokens) => t.cost, fmt: (n: number) => usd(n) },
  { v: "calls", label: "调用", get: (t: AgUsageTokens) => t.calls, fmt: (n: number) => String(Math.round(n)) },
  { v: "errors", label: "失败", get: (t: AgUsageTokens) => t.errors, fmt: (n: number) => String(Math.round(n)) },
] as const;
const bytes = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1e3)} KB`);
const share = (rows: (AgUsageTokens & { id: string })[]) => {
  const top = rows.slice(0, 6).map((r, i) => ({ key: `k${i}`, label: r.id, value: r.input + r.output, color: `var(--chart-${(i % 5) + 1})` }));
  const rest = rows.slice(6).reduce((n, r) => n + r.input + r.output, 0);
  return rest > 0 ? [...top, { key: "rest", label: "其他", value: rest, color: "var(--muted-foreground)" }] : top;
};
const hitRate = (t: AgUsageTokens) => (t.input + t.cacheRead > 0 ? `${Math.round((t.cacheRead / (t.input + t.cacheRead)) * 100)}%` : "-");

// 额度窗口的重置时间 (同 t3code UsageLimits 的 "n 小时后重置")
function resetText(at: string): string {
  const ms = Date.parse(at) - Date.now();
  if (!Number.isFinite(ms)) return "";
  if (ms <= 0) return "已到重置时间";
  const h = ms / 3600e3;
  return h >= 24 ? `${Math.round(h / 24)} 天后重置` : h >= 1 ? `${Math.round(h)} 小时后重置` : `${Math.max(1, Math.round(ms / 60e3))} 分钟后重置`;
}

// Tokens 按类型 (同 t3code UsageOverview 的 Tokens by type): 未缓存输入 / 缓存读取 / 缓存写入 / 输出
const byType = (t: AgUsageTokens) =>
  [
    { key: "in", label: "未缓存输入", value: t.input, color: "var(--chart-1)" },
    { key: "cr", label: "缓存读取", value: t.cacheRead, color: "var(--chart-2)" },
    { key: "cw", label: "缓存写入", value: t.cacheWrite, color: "var(--chart-3)" },
    { key: "out", label: "输出", value: t.output, color: "var(--chart-4)" },
  ].filter((x) => x.value > 0);
const processed = (t: AgUsageTokens) => t.input + t.cacheRead + t.cacheWrite + t.output;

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
        const more = a.windows.slice(1);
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
            {w?.resetsAt && <div className="mt-1 text-xs text-muted-foreground">{resetText(w.resetsAt)}</div>}
            {more.map((x) => (
              <div key={x.name} className="mt-1.5 flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
                <span className="truncate">{x.name}</span>
                <span className="tabular-nums text-foreground">{x.display ?? `${Math.round(100 - x.used)}%`}</span>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

function Rows({ title, rows, icon, head = "名称", tools }: { title: string; rows: (AgUsageTokens & { id: string })[]; icon?: boolean; head?: string; tools?: ReactNode }) {
  if (!rows.length) return null;
  return (
    <section className="space-y-2">
      <div className="flex items-center gap-2">
        <h3 className="flex-1 text-sm font-medium">{title}</h3>
        {tools}
      </div>
      <div className="overflow-hidden rounded-xl border">
        <Table className="text-[13px]">
          <TableHeader>
            <TableRow>
              <TableHead>{head}</TableHead>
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

// 用量页按键 (同 t3code usage.period / usage.tokens / usage.cost): Ctrl/⌘+Shift+1..4 切时间段, 不在输入框里时 t / c 切 Tokens / 标价
function usePeriodKeys(setPeriod: (v: string) => void, setMetric: (v: string) => void): void {
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.isComposing || (t && (t.isContentEditable || t.tagName === "INPUT" || t.tagName === "TEXTAREA"))) return;
      const n = e.code.startsWith("Digit") ? Number(e.code.slice(5)) : 0;
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && n >= 1 && n <= PERIODS.length) {
        e.preventDefault();
        return setPeriod(PERIODS[n - 1]?.v ?? "today");
      }
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (e.key === "t") setMetric("tokens");
      if (e.key === "c") setMetric("cost");
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [setPeriod, setMetric]);
}

export function UsagePage({ host }: { host: string }) {
  const c = useConn(host);
  const [period, setPeriod] = useState<string>("month");
  const [data, setData] = useState<AgUsageSummary | null>(null);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);
  const [metric, setMetric] = useState<string>("tokens");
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
  const m = METRICS.find((x) => x.v === metric) ?? METRICS[0];
  const chart = s?.series.map((r) => ({ t: r.label, v: m.get(r), calls: r.calls })) ?? [];
  const [by, setBy] = useState<string>("model");
  usePeriodKeys(setPeriod, setMetric);
  const bucket = s?.bucket === "hour" ? "小时" : "日期";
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
          {s?.since && <span className="text-xs text-muted-foreground">自 {s.since.slice(0, 16).replace("T", " ")} 起 · magpie</span>}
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
            <div className="grid grid-cols-2 divide-x divide-y rounded-xl border bg-card md:grid-cols-4 md:divide-y-0">
              <Cell value={s.decodeTps ? `${Math.round(s.decodeTps)} tok/s` : "-"} label="生成速度" sub="解码阶段平均" />
              <Cell value={s.ttftMs ? `${(s.ttftMs / 1000).toFixed(1)} 秒` : "-"} label="首 token" sub="平均等待" />
              <Cell value={String((s.retried ?? 0) + (s.canceled ?? 0))} label="重试 / 取消" sub={`重试 ${s.retried ?? 0} · 取消 ${s.canceled ?? 0}`} />
              <Cell value={s.upload ? bytes(s.upload.total) : "-"} label="上行流量" sub={s.upload ? `图片 ${bytes(s.upload.images)} · 系统提示 ${bytes(s.upload.system)}` : undefined} />
            </div>
            {chart.length > 1 && (
              <div className="rounded-xl border bg-card p-4">
                <ToggleGroup type="single" variant="outline" size="sm" className="mb-3" value={metric} onValueChange={(v) => v && setMetric(v)}>
                  {METRICS.map((x) => (
                    <ToggleGroupItem key={x.v} value={x.v}>
                      {x.label}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
                <MixChart
                  data={chart}
                  x="t"
                  height={220}
                  highlightLast
                  totalFormatter={m.fmt}
                  leftFormatter={m.fmt}
                  series={[
                    { key: "v", label: m.label, style: "bar" },
                    { key: "calls", label: "调用", style: "line", axis: "right" },
                  ]}
                />
              </div>
            )}
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
              {byType(s).length > 0 && (
                <div className="rounded-xl border bg-card p-4">
                  <div className="mb-2 text-sm font-medium">按类型 · 处理的 Tokens</div>
                  <Donut data={byType(s)} center={formatTokens(processed(s))} centerLabel="含缓存" size={160} />
                </div>
              )}
              {[
                { title: "按客户端", rows: s.agents },
                { title: "按模型", rows: s.models },
                { title: "按账号", rows: s.accounts ?? [] },
              ].map((g) =>
                g.rows.length ? (
                  <div key={g.title} className="rounded-xl border bg-card p-4">
                    <div className="mb-2 text-sm font-medium">{g.title} · Tokens 占比</div>
                    <Donut data={share(g.rows)} center={formatTokens(g.rows.reduce((n, r) => n + r.input + r.output, 0))} centerLabel="Tokens" size={160} />
                  </div>
                ) : null,
              )}
            </div>
            <Rows title="按客户端" rows={s.agents} icon />
            <Rows
              title={by === "time" ? `按${bucket}` : "按模型"}
              head={by === "time" ? bucket : "名称"}
              rows={by === "time" ? [...s.series].reverse().map((r) => ({ ...r, id: r.label })) : s.models}
              tools={
                <ToggleGroup type="single" variant="outline" size="sm" value={by} onValueChange={(v) => v && setBy(v)} aria-label="明细维度">
                  <ToggleGroupItem value="model">模型</ToggleGroupItem>
                  <ToggleGroupItem value="time">时间</ToggleGroupItem>
                </ToggleGroup>
              }
            />
            <Rows title="按账号" rows={s.accounts ?? []} />
            <Rows title="按 Provider Key" rows={s.providerKeys ?? []} />
            <Rows title="最近会话" rows={(s.recent ?? []).map((r) => ({ ...r, id: `${r.agent ?? "?"} · ${r.id.slice(0, 8)}` }))} icon />
          </>
        )}
      </div>
    </div>
  );
}
