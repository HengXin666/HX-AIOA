import type { HostCard } from "@hx-aioa/protocol";
import { LiveDot } from "@hx/ui/effects/live-dot";
import { Button } from "@hx/ui/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@hx/ui/ui/table";
import { ArrowDown, ArrowUp, ChevronsUpDown } from "lucide-react";
import { useState, type MouseEvent, type ReactNode } from "react";
import { NavLink } from "../../app/nav-link";
import { shortTime } from "../ChatList";
import { KIT_DOT, KIT_TEXT } from "../kit";
import { HOST_POINT, hostFace, PROBE_TONE, uptimeOf, usageTone, type HostFace, type HostVals } from "./host-model";
import { AlertChip, MiniBar, MiniBeats, pctOf } from "./host-parts";
import { rate } from "./ProbeCard";

// 方案 B · 表格 (Beszel 式): 一台一行, 点表头排序 (只在本页, 默认 在线在前再按名字), 点行进主机详情 (切点 ui.res.hosts.table)
type Key = "name" | "alert" | "cpu" | "mem" | "disk" | "net" | "load" | "beat" | "probe" | "up";
type Sort = { key: Key; desc: boolean } | null;
type Row = { h: HostCard; on: boolean; v: HostVals; face: HostFace };
const COLS: { key: Key; label: string; className?: string }[] = [
  { key: "name", label: "主机", className: "w-[12%]" },
  { key: "alert", label: "告警", className: "w-[18%]" },
  { key: "cpu", label: "CPU" },
  { key: "mem", label: "内存" },
  { key: "disk", label: "磁盘" },
  { key: "net", label: "网络" },
  { key: "load", label: "负载" },
  { key: "beat", label: "心跳" },
  { key: "probe", label: "探针" },
  { key: "up", label: "运行", className: "w-[10%]" },
];
// 每列排序取的数; 没有的排最后
const SORT_VAL: Record<Exclude<Key, "name">, (r: Row) => number | undefined> = {
  // 红的在前, 同档按最高读数; 离线排在告警之后, 都没有的最后
  alert: (r) => (r.face.alerts.length ? (r.face.alerts[0]!.tone === "danger" ? 1000 : 500) + r.face.alerts[0]!.value : r.face.state === "offline" ? 1 : undefined),
  cpu: (r) => r.v.cpu,
  mem: (r) => r.v.mem,
  disk: (r) => r.v.disk,
  net: (r) => (r.v.rx === undefined && r.v.tx === undefined ? undefined : (r.v.rx ?? 0) + (r.v.tx ?? 0)),
  load: (r) => r.v.load,
  beat: (r) => r.h.avail,
  probe: (r) => r.h.info.pv,
  up: (r) => (r.on ? r.h.info.bootAt && -r.h.info.bootAt : undefined),
};

function sorted(rows: Row[], sort: Sort): Row[] {
  if (!sort) return rows;
  const dir = sort.desc ? -1 : 1;
  if (sort.key === "name") return [...rows].sort((a, b) => dir * a.h.subject.localeCompare(b.h.subject));
  const get = SORT_VAL[sort.key];
  return [...rows].sort((a, b) => {
    const x = get(a);
    const y = get(b);
    if (x === undefined || y === undefined) return x === y ? 0 : x === undefined ? 1 : -1;
    return dir * (x - y);
  });
}

export function HostTable({ list, isOnline, valuesOf, hrefOf, onMenu }: { list: HostCard[]; isOnline: (h: HostCard) => boolean; valuesOf: (h: HostCard) => HostVals; hrefOf?: (h: HostCard) => string; onMenu?: (h: HostCard) => (e: MouseEvent) => void }) {
  const [sort, setSort] = useState<Sort>(null);
  const rows = list.map((h): Row => {
    const on = isOnline(h);
    const v = valuesOf(h);
    return { h, on, v, face: hostFace(h, on, v) };
  });
  const shown = sorted(rows, sort);
  // 再点同一列换方向, 第三次回到默认顺序; 名字先升序, 数字先降序
  const pick = (key: Key) =>
    setSort((s) => (s?.key !== key ? { key, desc: key !== "name" } : s.desc === (key !== "name") ? { key, desc: !s.desc } : null));
  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-card" data-point={HOST_POINT.table}>
      <Table className="min-w-[68rem] table-fixed">
        <TableHeader>
          <TableRow>
            {COLS.map((c) => (
              <TableHead key={c.key} className={c.className} aria-sort={sort?.key === c.key ? (sort.desc ? "descending" : "ascending") : "none"}>
                <Button variant="ghost" size="sm" className="-ml-2 h-7 px-2 text-xs text-muted-foreground" onClick={() => pick(c.key)}>
                  {c.label}
                  {sort?.key === c.key ? sort.desc ? <ArrowDown /> : <ArrowUp /> : <ChevronsUpDown className="opacity-40" />}
                </Button>
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.map((r) => (
            <HostTr key={r.h.subject} r={r} href={hrefOf?.(r.h)} onMenu={onMenu?.(r.h)} />
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function HostTr({ r, href, onMenu }: { r: Row; href?: string; onMenu?: (e: MouseEvent) => void }) {
  const { h, on, v, face } = r;
  const live = face.state === "online";
  return (
    <TableRow className={`relative ${href ? "cursor-pointer" : ""}`} onContextMenu={onMenu}>
      <TableCell>
        <div className="flex min-w-0 items-center gap-2">
          <LiveDot tone={on ? "success" : "muted"} live={on} />
          {/* 名字是真链接, 撑满整行: 点哪儿都进详情, 中键新标签页 */}
          {href ? (
            <NavLink href={href} className="min-w-0 truncate font-medium after:absolute after:inset-0">
              {h.subject}
            </NavLink>
          ) : (
            <span className="min-w-0 truncate font-medium">{h.subject}</span>
          )}
        </div>
      </TableCell>
      <TableCell>
        <div className="flex min-w-0">
          {face.state !== "offline" && !face.alerts.length ? (
            <span className="text-xs text-muted-foreground">-</span>
          ) : (
            <AlertChip subject={h.subject} face={face} seen={h.seen} link={Boolean(href)} />
          )}
        </div>
      </TableCell>
      <UsageCell pct={v.cpu} live={live} />
      <UsageCell pct={v.mem} live={live} />
      <UsageCell pct={v.disk} live={live} />
      <TableCell className={`text-xs tabular-nums ${live ? "" : "text-muted-foreground"}`}>
        <div className="flex flex-col">
          <span>↓ {rate(v.rx)}</span>
          <span>↑ {rate(v.tx)}</span>
        </div>
      </TableCell>
      <TableCell className={`tabular-nums ${live ? "" : "text-muted-foreground"}`}>{v.load?.toFixed(2) ?? "-"}</TableCell>
      <TableCell>
        <div className="flex w-20 flex-col gap-1">
          <span className="text-xs text-muted-foreground tabular-nums">{h.avail === undefined ? "-" : `${h.avail.toFixed(2)}%`}</span>
          <MiniBeats beats={h.beats} />
        </div>
      </TableCell>
      <TableCell>
        <Dot color={KIT_DOT[PROBE_TONE[face.probe.kind]]}>{face.probe.text}</Dot>
      </TableCell>
      <TableCell className="truncate text-xs text-muted-foreground tabular-nums">
        {on ? (h.info.bootAt ? uptimeOf(h.info.bootAt) : "-") : `离线于 ${shortTime(h.seen)}`}
      </TableCell>
    </TableRow>
  );
}

// 值在上, 细条在下; 离线的读数是旧快照, 整格灰
function UsageCell({ pct, live }: { pct?: number; live: boolean }) {
  const tone = usageTone(pct);
  const text = live && (tone === "danger" || tone === "warning") ? KIT_TEXT[tone] : live ? "" : "text-muted-foreground";
  return (
    <TableCell>
      <div className="flex w-20 flex-col gap-1">
        <span className={`text-sm tabular-nums ${text}`}>{pctOf(pct)}</span>
        {pct !== undefined && <MiniBar pct={pct} muted={!live} />}
      </div>
    </TableCell>
  );
}

function Dot({ color, children }: { color: string; children: ReactNode }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs">
      <span aria-hidden className="size-1.5 shrink-0 rounded-full" style={{ background: color }} />
      <span className="truncate tabular-nums">{children}</span>
    </span>
  );
}
