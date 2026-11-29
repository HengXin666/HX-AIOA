import type { MouseEvent } from "react";
import { usePointMenu } from "../kit/PointMenu";
import { hostMenu } from "../resources/hostMenu";
import { useHostActions } from "../resources/hostActions";
import {
  FIELD_CPU,
  FIELD_DISK,
  FIELD_MEM,
  FIELD_TEMP,
  PATH_CF_USAGE,
  type HostCard,
} from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Progress } from "@hx/ui/ui/progress";
import { Skeleton } from "@hx/ui/ui/skeleton";
import { ChevronRight, Cloud, HeartPulse } from "lucide-react";
import { useResources } from "../../app/hooks";
import { href } from "../../app/router";
import { api } from "../../core/auth";
import { shortTime } from "../ChatList";
import { useOnce } from "../resources/useOnce";
import { GHeartbeat, GQuota } from "./glyphs";
import { Panel, Quiet, TONE } from "./parts";

// "服务器" 看板 (#167, 对照安卓 Boards.ServerBoard): 只放一眼能看的摘要, 细节在资源页 (主机 / CF 额度), 两边不重复。
// 每台设备一张小卡: 在线, CPU 温度, CPU / 内存 / 磁盘, 最近一段心跳; CF 只列今天最紧的几项
type Quota = { key: string; label: string; used: number; limit: number };
type CfUsage = { configured: boolean; at?: number; items?: Quota[] };

const BEAT = {
  g: TONE.success,
  y: TONE.warning,
  r: TONE.danger,
  n: "var(--muted)",
} as Record<string, string>;
const BEATS_SHOWN = 24;
const QUOTAS_SHOWN = 3;
const PCT = 100;
const TEMP_WARN = 80;
const TEMP_HOT = 90;
const LOAD_WARN = 80;
const LOAD_HOT = 90;
const heat = (v: number, warn: number, hot: number) =>
  v >= hot ? TONE.danger : v >= warn ? TONE.warning : undefined;

export function ServerBoard() {
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      <Devices />
      <CfToday />
    </div>
  );
}

function Devices() {
  const { probes, hosts } = useResources();
  const on = new Set(probes);
  const menu = usePointMenu();
  const actions = useHostActions();
  return (
    <Panel
      title="设备"
      icon={<GHeartbeat />}
      count={hosts.length}
      hint="温度是 CPU 温度, 心跳条是最近一段: 绿正常, 黄延迟大, 红失联"
      className="lg:col-span-8"
      action={<More to={href({ name: "res", tab: "hosts" })} label="主机" />}
    >
      {!hosts.length && <Quiet icon={<HeartPulse />}>还没有探针</Quiet>}
      <div className="@container">
        <div className="grid grid-cols-1 gap-3 @sm:grid-cols-2 @3xl:grid-cols-3">
          {hosts.map((h) => (
            <Device
              key={h.subject}
              h={h}
              online={on.has(h.subject) || h.online}
              onContextMenu={menu.open(() => [...hostMenu(h), ...actions.items(h, on.has(h.subject) || h.online)])}
            />
          ))}
        </div>
      </div>
      {menu.node}
      {actions.node}
    </Panel>
  );
}

function Device({
  h,
  online,
  onContextMenu,
}: {
  h: HostCard;
  online: boolean;
  onContextMenu: (e: MouseEvent) => void;
}) {
  const v = h.last?.values ?? {};
  const temp = v[FIELD_TEMP];
  const beats = [...(h.beats ?? "")].slice(-BEATS_SHOWN);
  const stats = [
    { label: "CPU", value: v[FIELD_CPU] },
    { label: "内存", value: v[FIELD_MEM] },
    { label: "磁盘", value: v[FIELD_DISK] },
  ];
  return (
    <a
      href={href({ name: "res", tab: "hosts", id: h.subject })}
      onContextMenu={onContextMenu}
      className="flex flex-col gap-2.5 rounded-xl border border-border p-3 transition-colors hover:bg-muted/50"
    >
      <div className="flex items-center gap-2">
        <span
          className="size-2 shrink-0 rounded-full"
          style={{ background: online ? TONE.success : TONE.muted }}
        />
        <span className="min-w-0 flex-1 truncate text-sm font-medium">
          {h.info.hostname ?? h.subject}
        </span>
        {online && temp !== undefined ? (
          <span
            className="font-mono text-sm tabular-nums"
            style={{ color: heat(temp, TEMP_WARN, TEMP_HOT) }}
          >
            {Math.round(temp)}°C
          </span>
        ) : (
          !online && (
            <span className="text-xs text-muted-foreground">
              离线 · {shortTime(h.seen)}
            </span>
          )
        )}
      </div>
      {online && (
        <div className="grid grid-cols-3 gap-2">
          {stats.map((s) => (
            <span key={s.label} className="flex flex-col">
              <span
                className="font-mono text-[13px] tabular-nums"
                style={{
                  color:
                    s.value === undefined
                      ? undefined
                      : heat(s.value, LOAD_WARN, LOAD_HOT),
                }}
              >
                {s.value === undefined ? "-" : `${Math.round(s.value)}%`}
              </span>
              <span className="text-[11px] text-muted-foreground">
                {s.label}
              </span>
            </span>
          ))}
        </div>
      )}
      <div className="flex items-center gap-2">
        <div className="flex h-1.5 flex-1 gap-px">
          {beats.map((c, i) => (
            <span
              key={i}
              className="flex-1 rounded-[1px]"
              style={{ background: BEAT[c] ?? BEAT.n }}
            />
          ))}
        </div>
        {h.avail !== undefined && (
          <span className="text-[11px] text-muted-foreground tabular-nums">
            {h.avail.toFixed(1)}%
          </span>
        )}
      </div>
    </a>
  );
}

function CfToday() {
  const r = useOnce("cf-usage", () => api<CfUsage>(PATH_CF_USAGE));
  const u = r.data;
  const items = [...(u?.items ?? [])]
    .sort((a, b) => b.used / (b.limit || 1) - a.used / (a.limit || 1))
    .slice(0, QUOTAS_SHOWN);
  return (
    <Panel
      title="CF 今天"
      icon={<GQuota />}
      hint={
        u?.at
          ? `最紧的 ${QUOTAS_SHOWN} 项 · ${shortTime(u.at)}`
          : "UTC 0 点重置"
      }
      className="lg:col-span-4"
      action={<More to={href({ name: "res", tab: "cf" })} label="详情" />}
    >
      {!u && !r.error && <Skeleton className="h-32 w-full" />}
      {r.error && <Quiet icon={<Cloud />}>{r.error}</Quiet>}
      {u && !u.configured && (
        <Quiet icon={<Cloud />}>服务端没有配置 CF 读取令牌</Quiet>
      )}
      {items.map((it) => {
        const pct = (it.used / (it.limit || 1)) * PCT;
        return (
          <div key={it.key} className="flex flex-col gap-1.5 py-1">
            <div className="flex items-baseline justify-between text-sm">
              <span className="truncate">{it.label}</span>
              <span
                className="font-mono tabular-nums"
                style={{ color: heat(pct, LOAD_WARN, LOAD_HOT) }}
              >
                {pct.toFixed(1)}%
              </span>
            </div>
            <Progress value={Math.min(PCT, pct)} className="h-1" />
          </div>
        );
      })}
    </Panel>
  );
}

function More({ to, label }: { to: string; label: string }) {
  return (
    <Button asChild size="xs" variant="ghost">
      <a href={to}>
        {label}
        <ChevronRight />
      </a>
    </Button>
  );
}
