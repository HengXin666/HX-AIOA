import { PATH_CF_STORAGE, PATH_CF_ZONES } from "@hx-aioa/protocol";
import { AreaTrend, Donut } from "@hx/ui/data";
import { Badge } from "@hx/ui/ui/badge";
import { Skeleton } from "@hx/ui/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@hx/ui/ui/toggle-group";
import { Database, Globe } from "lucide-react";
import { useState } from "react";
import { api } from "../../core/auth";
import { LOCALE } from "../../core/constants";
import { sizeText } from "../MessageParts";
import { GStorage, GTraffic } from "../overview/glyphs";
import { KitBlock, KitQuiet, TONE } from "../kit";
import { useOnce } from "./useOnce";

// CF 额度页下半: R2 / KV / D1 存储与站点流量 (#167 从总览 "服务器" 挪来, 总览只留一眼能看的摘要)
// 与 server/src/api-cf*.ts 同形 (协议包里没有, 这里只读)
type Quota = {
  key: string;
  label: string;
  used: number;
  limit: number;
  unit: string;
  period: string;
};
type CfStore = {
  kind: "r2" | "kv" | "d1";
  id: string;
  name: string;
  bytes: number;
  objects?: number;
};
type CfStorage = {
  configured: boolean;
  at?: number;
  quotas?: Quota[];
  stores?: CfStore[];
  errors?: string[];
};
type CfPoint = {
  t: string;
  req: number;
  cached: number;
  threats: number;
  bytes: number;
};
type CfZone = {
  id: string;
  name: string;
  plan?: string;
  req: number;
  cached: number;
  bytes: number;
  threats: number;
  series: CfPoint[];
  hosts: { host: string; req: number }[];
};
type CfZones = {
  configured: boolean;
  at?: number;
  zones?: CfZone[];
  workerDayLimit?: number;
};

const STORES_SHOWN = 6;
const QUOTAS_SHOWN = 4;
const HOSTS_SHOWN = 4;
const PCT = 100;
const num = (n: number) =>
  n.toLocaleString(LOCALE, { maximumFractionDigits: 1 });
const fmt = (unit: string) => (v: number) =>
  unit === "B" ? sizeText(v) : num(v);

export function CfStores() {
  const r = useOnce("cf-storage", () => api<CfStorage>(PATH_CF_STORAGE));
  const s = r.data;
  const stores = [...(s?.stores ?? [])]
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, STORES_SHOWN);
  return (
    <KitBlock
      title="R2 / KV / D1"
      icon={<GStorage />}
      hint={s?.errors?.length ? s.errors[0] : "按月或不重置的存储额度"}
    >
      {!s && !r.error && <Skeleton className="h-40 w-full" />}
      {r.error && <KitQuiet icon={<Database />}>{r.error}</KitQuiet>}
      {stores.length > 0 && (
        <Donut
          data={stores.map((x) => ({
            key: x.id,
            label: `${x.kind.toUpperCase()} ${x.name}`,
            value: x.bytes,
          }))}
          center={sizeText(stores.reduce((n, x) => n + x.bytes, 0))}
          centerLabel="已用"
          size={210}
        />
      )}
      {s?.quotas?.slice(0, QUOTAS_SHOWN).map((q) => (
        <div key={q.key} className="flex items-center justify-between text-xs">
          <span className="text-muted-foreground">
            {q.label} ({q.period})
          </span>
          <span className="text-foreground tabular-nums">
            {fmt(q.unit)(q.used)} / {fmt(q.unit)(q.limit)}
          </span>
        </div>
      ))}
    </KitBlock>
  );
}

export function CfZonesPanel() {
  const [range, setRange] = useState<"1d" | "7d">("1d");
  const r = useOnce(`cf-zones-${range}`, () =>
    api<CfZones>(`${PATH_CF_ZONES}?range=${range}`),
  );
  const zones = r.data?.zones ?? [];
  return (
    <KitBlock
      title="站点流量"
      icon={<GTraffic />}
      count={zones.length}
      hint={
        r.data?.workerDayLimit
          ? `Worker 每日额度 ${num(r.data.workerDayLimit)} 次`
          : undefined
      }
      action={
        <ToggleGroup
          type="single"
          size="sm"
          variant="outline"
          value={range}
          onValueChange={(v) => v && setRange(v as "1d" | "7d")}
        >
          <ToggleGroupItem value="1d">24 小时</ToggleGroupItem>
          <ToggleGroupItem value="7d">7 天</ToggleGroupItem>
        </ToggleGroup>
      }
    >
      {!r.data && !r.error && <Skeleton className="h-48 w-full" />}
      {r.error && <KitQuiet icon={<Globe />}>{r.error}</KitQuiet>}
      <div className="grid gap-4 md:grid-cols-2">
        {zones.map((z) => (
          <div
            key={z.id}
            className="flex flex-col gap-2 rounded-lg border border-border p-3"
          >
            <div className="flex items-baseline gap-2">
              <span className="font-medium text-foreground">{z.name}</span>
              <span className="text-xs text-muted-foreground">
                {num(z.req)} 请求 · 缓存{" "}
                {z.req ? Math.round((z.cached / z.req) * PCT) : 0}% ·{" "}
                {sizeText(z.bytes)}
              </span>
            </div>
            <AreaTrend
              data={z.series.map((p) => ({
                t: p.t.slice(range === "1d" ? 11 : 5, range === "1d" ? 16 : 10),
                req: p.req,
                cached: p.cached,
              }))}
              x="t"
              series={[
                { key: "req", label: "请求", color: TONE.primary },
                { key: "cached", label: "命中缓存", color: TONE.success },
              ]}
              height={140}
            />
            <div className="flex flex-wrap gap-1">
              {z.hosts.slice(0, HOSTS_SHOWN).map((h) => (
                <Badge key={h.host} variant="secondary">
                  {h.host} {num(h.req)}
                </Badge>
              ))}
            </div>
          </div>
        ))}
      </div>
    </KitBlock>
  );
}
