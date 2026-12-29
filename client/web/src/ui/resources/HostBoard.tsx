import type { HostCard } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { ArrowDown, ArrowLeftRight, ArrowUp, CircleCheck, CircleX, Gauge, Server } from "lucide-react";
import type { ReactNode } from "react";
import { KIT_TEXT, KitChips, TONE } from "../kit";
import { FILTER_LABEL, HOST_FILTERS, HOST_POINT, hostSummary, mbpsOf, type HostFilter, type HostVals, type WallQuery } from "./host-model";

// 主机墙顶部 (#34257, 按 dstatus 首页图重写, 切点 ui.res.hosts.summary): 左 节点情况 (总节点 / 在线 / 离线 三格, 底行 告警 / 旧版探针), 右 网络情况 (在线主机 ↓↑ 合计 Mbps);
// 下面一排筛选胶囊 (图里是按地区, 我们没有地区字段, 换成 全部 / 告警 / 离线 / 旧版, 切点 ui.res.hosts.filter)
// 图里没数据的不画: 到期 / 剩余价值 / 月均 / 累计流量 / 带宽上限条 / 地球
type Props = {
  list: HostCard[];
  isOnline: (h: HostCard) => boolean;
  valuesOf: (h: HostCard) => HostVals;
  query: WallQuery & { set: (p: Partial<WallQuery>) => void };
  extra?: ReactNode;
};

const PANEL = "flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-4";

export function HostBoard({ list, isOnline, valuesOf, query, extra }: Props) {
  const s = hostSummary(list, isOnline, valuesOf);
  const count: Record<HostFilter, number> = { alert: s.alerts, offline: s.offline, old: s.old };
  const down = mbpsOf(s.rx);
  const up = mbpsOf(s.tx);
  return (
    <div className="flex min-w-0 flex-col gap-3" data-point={HOST_POINT.summary}>
      <div className="grid min-w-0 gap-4 [grid-template-columns:repeat(auto-fit,minmax(340px,1fr))]">
        <section className={PANEL} aria-label="节点情况">
          <PanelHead icon={<Gauge />} title="节点情况" right={extra} />
          <div className="grid grid-cols-3 gap-2.5">
            <Tile value={s.total} label="总节点" icon={<Server />} onClick={() => query.set({ filter: null, q: "" })} />
            <Tile value={s.online} label="在线节点" icon={<CircleCheck />} color={TONE.success} />
            <Tile value={s.offline} label="离线节点" icon={<CircleX />} color={TONE.danger} on={query.filter === "offline"} onClick={() => query.set({ filter: query.filter === "offline" ? null : "offline" })} />
          </div>
          <div className="flex items-center gap-3 border-t border-border/60 pt-2.5 text-xs text-muted-foreground">
            <span>
              告警 <b className={`font-mono tabular-nums ${s.alerts ? KIT_TEXT[s.hot ? "danger" : "warning"] : ""}`}>{s.alerts}</b> 台
            </span>
            <span>
              旧版探针 <b className={`font-mono tabular-nums ${s.old ? KIT_TEXT.warning : ""}`}>{s.old}</b> 台
            </span>
            <span className="ml-auto">按最新读数, 80% 起黄 90% 起红</span>
          </div>
        </section>
        <section className={PANEL} aria-label="网络情况">
          <PanelHead icon={<ArrowLeftRight />} title="网络情况" right={<span className="text-xs text-muted-foreground">在线 {s.online} 台实时合计</span>} />
          <div className="grid grid-cols-2 gap-2.5">
            <Speed icon={<ArrowDown />} label="下载" num={down.num} unit={down.unit} color={TONE.success} />
            <Speed icon={<ArrowUp />} label="上传" num={up.num} unit={up.unit} color={TONE.primary} />
          </div>
          <div className="mt-auto flex items-center gap-3 border-t border-border/60 pt-2.5 text-xs text-muted-foreground">
            <Busiest label="下载最多" top={top(list, isOnline, valuesOf, "rx")} />
            <Busiest label="上传最多" top={top(list, isOnline, valuesOf, "tx")} />
          </div>
        </section>
      </div>
      <div data-point={HOST_POINT.filter}>
        <KitChips<HostFilter>
          label="筛选主机"
          look="outline"
          all="全部"
          allCount={s.total}
          options={HOST_FILTERS.map((f) => ({ value: f, label: FILTER_LABEL[f], count: count[f] }))}
          value={query.filter}
          onChange={(filter) => query.set({ filter })}
        />
      </div>
    </div>
  );
}

/** 在线主机里这一项最大的那台 (网络情况底行) */
function top(list: HostCard[], isOnline: (h: HostCard) => boolean, valuesOf: (h: HostCard) => HostVals, f: "rx" | "tx"): { name: string; kbps: number } | null {
  let best: { name: string; kbps: number } | null = null;
  for (const h of list) {
    const k = isOnline(h) ? valuesOf(h)[f] : undefined;
    if (k !== undefined && (!best || k > best.kbps)) best = { name: h.subject, kbps: k };
  }
  return best;
}

function Busiest({ label, top: t }: { label: string; top: { name: string; kbps: number } | null }) {
  const r = mbpsOf(t?.kbps);
  return (
    <span className="min-w-0 truncate">
      {label} {t ? <b className="font-medium text-foreground">{t.name}</b> : "-"} {t && <span className="font-mono tabular-nums">{`${r.num} ${r.unit}`}</span>}
    </span>
  );
}

function PanelHead({ icon, title, right }: { icon: ReactNode; title: string; right?: ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="flex size-7 items-center justify-center rounded-lg border border-border [&>svg]:size-4" style={{ color: TONE.primary }}>
        {icon}
      </span>
      <h2 className="text-base font-semibold">{title}</h2>
      {right && <div className="ml-auto flex shrink-0 items-center gap-2">{right}</div>}
    </div>
  );
}

/** 节点数一格: 大数字 + 图标小字; 能点的按它筛 */
function Tile({ value, label, icon, color, on, onClick }: { value: number; label: string; icon: ReactNode; color?: string; on?: boolean; onClick?: () => void }) {
  const body = (
    <>
      <span className="font-mono text-2xl font-semibold tabular-nums" style={color ? { color } : undefined}>
        {value}
      </span>
      <span className="flex items-center gap-1 text-xs text-muted-foreground">
        <span className="[&_svg]:size-3.5" style={color ? { color } : undefined}>
          {icon}
        </span>
        {label}
      </span>
    </>
  );
  const cls = `flex h-[76px] flex-col items-center justify-center gap-1 rounded-lg border p-0 ${on ? "border-ring/60 bg-muted" : "border-transparent bg-muted/50"}`;
  if (!onClick) return <div className={cls}>{body}</div>;
  return (
    <Button variant="ghost" aria-pressed={on} onClick={onClick} className={`${cls} h-auto font-normal hover:border-ring/40`}>
      {body}
    </Button>
  );
}

function Speed({ icon, label, num, unit, color }: { icon: ReactNode; label: string; num: string; unit: string; color: string }) {
  return (
    <div className="flex items-center gap-3 rounded-lg bg-muted/50 px-4 py-4">
      <span className="[&>svg]:size-5" style={{ color }} aria-label={label}>
        {icon}
      </span>
      <span className="ml-auto font-mono text-2xl font-semibold tabular-nums">{num}</span>
      <span className="text-xs text-muted-foreground">{unit}</span>
    </div>
  );
}
