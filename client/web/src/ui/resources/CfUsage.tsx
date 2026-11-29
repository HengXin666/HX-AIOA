import { PATH_CF_USAGE } from "@hx-aioa/protocol";
import { Donut, formatCompact, Gauge } from "@hx/ui/data";
import { Skeleton } from "@hx/ui/ui/skeleton";
import { Cloud, Database, Gauge as GaugeIcon, Timer } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "../../core/auth";
import { LOCALE } from "../../core/constants";
import { shortTime } from "../ChatList";
import { sizeText } from "../MessageParts";
import { Quiet, Section, TONE, tint } from "../overview/parts";
import { CfStores, CfZonesPanel } from "./CfMore";
import { useOnce } from "./useOnce";

// 与 server/src/api-cf.ts 的 CfUsage 同形 (协议包里没有, 这里只读)
type Part = { name: string; used: number };
type Item = {
  key: string;
  label: string;
  used: number;
  limit: number;
  unit: string;
  by?: Part[];
};
type CfUsage = {
  configured: boolean;
  at?: number;
  day?: string;
  items?: Item[];
  split?: string;
  storage?: {
    storedBytes?: number;
    limit: number;
    hubBytes?: number;
    error?: string;
  };
};

const WARN_AT = 0.8;
const HALF_AT = 0.5;
const PCT = 100;
const MIN = 60_000;
const HOUR = 60 * MIN;
// worker 分色: 同总览的序列色
const PART = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
];
const num = (n: number) =>
  n.toLocaleString(LOCALE, { maximumFractionDigits: 1 });
const toneOf = (f: number) =>
  f >= WARN_AT ? TONE.danger : f >= HALF_AT ? TONE.warning : TONE.success;
const BANDS = [
  { to: HALF_AT * PCT, color: TONE.success },
  { to: WARN_AT * PCT, color: TONE.warning },
  { to: PCT, color: TONE.danger },
];

// 离 UTC 0 点重置还有多久, 每分钟走一次
function useReset(): string {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), MIN);
    return () => clearInterval(t);
  }, []);
  const d = new Date(now);
  const next = Date.UTC(
    d.getUTCFullYear(),
    d.getUTCMonth(),
    d.getUTCDate() + 1,
  );
  const left = next - now;
  return `${Math.floor(left / HOUR)} 小时 ${Math.floor((left % HOUR) / MIN)} 分`;
}

// CF 额度 (对照安卓 CfUsagePage, #167 可视化): 顶部每项一个仪表, 下面每项按 worker 拆的堆叠条与占比环, 存储单列
export function CfUsagePage() {
  const r = useOnce("cf", () => api<CfUsage>(PATH_CF_USAGE));
  const reset = useReset();
  const u = r.data;
  const items = u?.items ?? [];
  const top = [...items].sort(
    (a, b) => b.used / (b.limit || 1) - a.used / (a.limit || 1),
  )[0];
  return (
    <div className="h-full w-full overflow-y-auto">
      <div className="flex w-full flex-col gap-4 p-4 md:p-6 3xl:px-8">
        {r.error && <p className="text-sm text-destructive">{r.error}</p>}
        {r.busy && <Skeleton className="h-48 w-full rounded-xl" />}
        {u && !u.configured && (
          <Quiet icon={<Cloud />}>
            服务端没有配置 CF_API_TOKEN, 见 docs/deploy/cf-usage.md
          </Quiet>
        )}
        {u?.configured && (
          <>
            <div className="grid gap-4 lg:grid-cols-3">
              <Hero
                icon={<GaugeIcon />}
                label="今天最高"
                value={
                  top
                    ? `${((top.used / (top.limit || 1)) * PCT).toFixed(1)}%`
                    : "-"
                }
                sub={top?.label ?? ""}
                color={top ? toneOf(top.used / (top.limit || 1)) : TONE.muted}
              />
              <Hero
                icon={<Timer />}
                label="距离重置 (UTC 0 点)"
                value={reset}
                sub={u.day ? `统计日 ${u.day}` : ""}
                color={TONE.primary}
              />
              <Hero
                icon={<Cloud />}
                label="数据时间"
                value={u.at ? shortTime(u.at) : "-"}
                sub="服务端缓存 10 分钟, 任一项到 80% 在 CF 额度群提醒"
                color={TONE.teal}
              />
            </div>
            <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
              {items.map((it) => {
                const f = it.limit ? it.used / it.limit : 0;
                return (
                  <Section
                    key={it.key}
                    title={it.label}
                    icon={<GaugeIcon />}
                    tone={
                      f >= WARN_AT
                        ? "danger"
                        : f >= HALF_AT
                          ? "warning"
                          : "success"
                    }
                  >
                    <Gauge
                      value={Math.min(PCT, f * PCT)}
                      max={PCT}
                      bands={BANDS}
                      format={(v) => `${v.toFixed(1)}%`}
                      size={150}
                      className="mx-auto"
                    />
                    <p className="text-center text-xs text-muted-foreground tabular-nums">
                      {num(it.used)} / {num(it.limit)} {it.unit}
                    </p>
                  </Section>
                );
              })}
            </div>
            <div className="grid gap-4 xl:grid-cols-2">
              {items.map((it) => (
                <Split key={it.key} it={it} />
              ))}
              {u.storage && <Storage s={u.storage} />}
            </div>
            {u.split && (
              <p className="text-xs text-muted-foreground">
                按 worker 拆分失败: {u.split}
              </p>
            )}
            <div className="grid gap-4 xl:grid-cols-[2fr_3fr]">
              <CfStores />
              <CfZonesPanel />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Hero({
  icon,
  label,
  value,
  sub,
  color,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  sub: string;
  color: string;
}) {
  return (
    <div className="flex items-center gap-4 rounded-xl border border-border bg-card p-4">
      <span
        className="grid size-11 shrink-0 place-items-center rounded-xl [&>svg]:size-5"
        style={{ color, background: tint(color) }}
      >
        {icon}
      </span>
      <span className="min-w-0">
        <span className="block text-xs text-muted-foreground">{label}</span>
        <span
          className="block text-2xl font-semibold tabular-nums"
          style={{ color }}
        >
          {value}
        </span>
        <span className="block truncate text-xs text-muted-foreground">
          {sub}
        </span>
      </span>
    </div>
  );
}

// 一项额度按 worker 拆: 堆叠条 (占额度的比例) + 占比环
function Split({ it }: { it: Item }) {
  const f = it.limit ? it.used / it.limit : 0;
  const parts = it.by?.length ? it.by : [{ name: "全部", used: it.used }];
  const pct = (n: number) =>
    `${Math.min(PCT, it.limit ? (n / it.limit) * PCT : 0)}%`;
  return (
    <Section
      title={it.label}
      icon={<Cloud />}
      tone="primary"
      hint={`${num(it.used)} / ${num(it.limit)} ${it.unit}, ${(f * PCT).toFixed(1)}%`}
    >
      <div className="flex items-center gap-5">
        <Donut
          data={parts.map((p, i) => ({
            key: p.name,
            label: p.name,
            value: p.used,
            color: PART[i % PART.length],
          }))}
          centerLabel="今天"
          center={formatCompact(it.used)}
          size={144}
          className="shrink-0"
        />
        <div className="flex min-w-0 flex-1 flex-col gap-3">
          <div
            className="relative flex h-3 w-full overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-valuenow={it.used}
            aria-valuemax={it.limit}
          >
            {parts.map((p, i) => (
              <div
                key={p.name}
                style={{
                  width: pct(p.used),
                  background: PART[i % PART.length],
                }}
              />
            ))}
            <span
              className="absolute inset-y-0 w-px bg-foreground/50"
              style={{ left: `${WARN_AT * PCT}%` }}
              title="80% 提醒线"
            />
          </div>
          <ul className="flex flex-col gap-1.5 text-xs">
            {parts.map((p, i) => (
              <li key={p.name} className="flex items-center gap-2">
                <span
                  className="size-2 shrink-0 rounded-sm"
                  style={{ background: PART[i % PART.length] }}
                />
                <span className="min-w-0 flex-1 truncate">{p.name}</span>
                <span className="text-muted-foreground tabular-nums">
                  {num(p.used)}
                </span>
                <span className="w-12 text-right text-muted-foreground tabular-nums">
                  {it.used ? ((p.used / it.used) * PCT).toFixed(0) : 0}%
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Section>
  );
}

function Storage({ s }: { s: NonNullable<CfUsage["storage"]> }) {
  const used = s.storedBytes ?? 0;
  const f = s.limit ? used / s.limit : 0;
  return (
    <Section
      title="存储 (不按天重置)"
      icon={<Database />}
      tone="teal"
      hint={`DO 存储 ${sizeText(used)} / ${sizeText(s.limit)}`}
    >
      <div className="flex items-center gap-5">
        <Gauge
          value={Math.min(PCT, f * PCT)}
          max={PCT}
          bands={BANDS}
          format={(v) => `${v.toFixed(1)}%`}
          size={150}
        />
        <div className="flex flex-col gap-1 text-sm">
          <span>
            DO 存储 <b className="tabular-nums">{sizeText(used)}</b> /{" "}
            {sizeText(s.limit)}
          </span>
          {s.hubBytes !== undefined && (
            <span className="text-muted-foreground">
              主库 {sizeText(s.hubBytes)}
            </span>
          )}
          {s.error && <span className="text-destructive">{s.error}</span>}
        </div>
      </div>
    </Section>
  );
}
