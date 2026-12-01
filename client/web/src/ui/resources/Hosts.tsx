import { usePointMenu } from "../kit/PointMenu";
import { hostMenu } from "./hostMenu";
import { HostAutoUpdate } from "./HostAuto";
import { HostButtons, useHostActions } from "./hostActions";
import type { HostCard } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@hx/ui/ui/sheet";
import { Plus, Server } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  useResources,
  useUser,
  useVisible,
  type Layout,
} from "../../app/hooks";
import { go } from "../../app/router";
import { LIVE_WINDOW_MS, LOCALE } from "../../core/constants";
import { nameOf, resources, unitOf } from "../../core/resources";
import { TimeSeries } from "../../charts/TimeSeries";
import type { SeriesDef } from "../../charts/timechart";
import { Quiet } from "../overview/parts";
import { AddHostDialog, agentDenied, ScopeFix } from "./ProbeDialogs";
import { gb, ProbeCard } from "./ProbeCard";
import { ProbeUpdateBadge, ProbeUpdateBar, useProbeUpdates } from "./ProbeUpdateBar";
import { updatingNow } from "../../core/probe-updates";

const PERCENT = "%";
const card = (subject: string): HostCard => ({
  subject,
  online: true,
  seen: Date.now(),
  info: {},
});

// 主机 (#167, 探针墙): 每台主机一张探针卡, 网格铺满; 看得见时全部 watch; 点卡片在右侧抽屉看完整时间序列, 不再左列表右详情
export function HostsPage({ subject }: { subject?: string; layout: Layout }) {
  const { probes, hosts } = useResources();
  const visible = useVisible();
  const owner = useUser()?.role === "owner";
  const [add, setAdd] = useState(false);
  const menu = usePointMenu();
  const actions = useHostActions(() => go({ name: "res", tab: "hosts" }));
  const on = new Set(probes);
  const run = useProbeUpdates();
  const up = (h: HostCard) => on.has(h.subject) || h.online || updatingNow(run, h.subject);
  const list = useMemo(() => {
    const map = new Map(hosts.map((h) => [h.subject, h]));
    for (const s of probes) if (!map.has(s)) map.set(s, card(s));
    return [...map.values()].sort(
      (a, b) =>
        Number(up(b)) - Number(up(a)) ||
        a.subject.localeCompare(b.subject),
    );
  }, [probes, hosts, run]);
  const key = list.map((h) => h.subject).join("\n");
  useEffect(() => {
    resources.watch(visible ? list.map((h) => h.subject) : []);
    return () => resources.watch([]);
  }, [key, visible]);
  const online = list.filter((h) => up(h)).length;
  const open = subject ? list.find((h) => h.subject === subject) : undefined;
  return (
    <div className="h-full w-full overflow-y-auto">
      <div className="flex w-full flex-col gap-4 p-4 md:p-6 3xl:px-8">
        <div className="flex items-center gap-3">
          <span className="text-sm text-muted-foreground">
            {online} / {list.length} 台在线
          </span>
          {owner && (
            <Button
              size="sm"
              variant="outline"
              className="ml-auto"
              onClick={() => setAdd(true)}
            >
              <Plus />
              添加主机
            </Button>
          )}
        </div>
        {owner && <ProbeUpdateBar hosts={list} isOnline={(h) => up(h)} />}
        {!list.length && (
          <Quiet icon={<Server />}>还没有探针, 点添加主机</Quiet>
        )}
        <div className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(340px,1fr))]">
          {list.map((h) => (
            <div
              key={h.subject}
              className="contents"
              onContextMenu={menu.open(() => [
                ...hostMenu(h, owner ? () => setAdd(true) : undefined),
                ...actions.items(h, up(h)),
              ])}
            >
              <ProbeCard
                key={h.subject}
                h={h}
                online={up(h)}
                onOpen={() => go({ name: "res", tab: "hosts", id: h.subject })}
                extra={
                  <>
                    {owner && <ProbeUpdateBadge h={h} />}
                    {agentDenied(h) && (
                      <Badge variant="outline" dot="warning" className="self-start">
                        Agent 缺权限, 点开看怎么修
                      </Badge>
                    )}
                  </>
                }
              />
            </div>
          ))}
        </div>
      </div>
      <AddHostDialog open={add} onOpenChange={setAdd} />
      {menu.node}
      {actions.node}
      <Sheet
        open={Boolean(subject)}
        onOpenChange={(o) => !o && go({ name: "res", tab: "hosts" })}
      >
        <SheetContent
          side="right"
          className="w-[640px] overflow-y-auto sm:max-w-[640px]"
        >
          {subject && (
            <Detail
              subject={subject}
              h={open}
              online={Boolean(open && up(open))}
            />
          )}
          {open && (
            <div className="px-4 pb-6">
              <HostButtons items={actions.items(open, up(open))} />
            </div>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

// 字段集合只在出现新字段时变, 不随每个点重渲染
function useFields(subject: string): string[] {
  const buf = resources.buffer(subject);
  const [fields, setFields] = useState(() => buf.fields());
  useEffect(() => {
    setFields(buf.fields());
    return buf.changed.on(() =>
      setFields((old) =>
        old.length === buf.fields().length ? old : buf.fields(),
      ),
    );
  }, [buf]);
  return fields;
}

function Detail({
  subject,
  h,
  online,
}: {
  subject: string;
  h?: HostCard;
  online: boolean;
}) {
  const fields = useFields(subject);
  const groups = useMemo(() => {
    const by = new Map<string, SeriesDef[]>();
    fields.forEach((f, i) => {
      const u = unitOf(f);
      by.set(u, [...(by.get(u) ?? []), { key: f, label: nameOf(f), color: i }]);
    });
    return [...by.entries()].sort(
      ([a], [b]) => Number(b === PERCENT) - Number(a === PERCENT),
    );
  }, [fields]);
  const info = h?.info;
  const buf = resources.buffer(subject);
  return (
    <div className="flex flex-col gap-4">
      <SheetHeader>
        <SheetTitle>{info?.hostname ?? subject}</SheetTitle>
        <SheetDescription>
          {[
            info?.os && `${info.os}${info.arch ? ` ${info.arch}` : ""}`,
            info?.cores && `${info.cores} 核`,
            info?.memTotal && `内存 ${gb(info.memTotal)}`,
            info?.diskTotal && `磁盘 ${gb(info.diskTotal)}`,
            info?.ip,
            info && (info.pv === undefined ? "探针旧版" : `探针 v${info.pv}`),
            info?.bootAt &&
              `开机 ${new Date(info.bootAt).toLocaleString(LOCALE)}`,
          ]
            .filter(Boolean)
            .join(", ")}
        </SheetDescription>
      </SheetHeader>
      <div className="flex flex-col gap-4 px-4 pb-6">
        {agentDenied(h) && (
          <ScopeFix subject={subject} shell={info?.shell === true} />
        )}
        {h && <ProbeCard h={h} online={online} compact />}
        {/* 自动更新紧跟主机卡片: 放到图表下面要滚到底才看得到 */}
        {h && <HostAutoUpdate h={h} />}
        {!groups.length && (
          <p className="text-sm text-muted-foreground">
            {online ? "等探针推送指标" : "探针离线, 没有实时数据"}
          </p>
        )}
        {groups.map(([unit, defs]) => (
          <div
            key={unit || "-"}
            className="rounded-xl border border-border bg-card p-3"
          >
            <h4 className="mb-1 text-sm font-medium">
              {defs.map((d) => d.label).join(" / ")}
              {unit && (
                <span className="ml-1 text-xs text-muted-foreground">
                  ({unit})
                </span>
              )}
            </h4>
            <TimeSeries
              source={buf}
              series={defs}
              unit={unit}
              windowMs={LIVE_WINDOW_MS}
              yMax={unit === PERCENT ? 100 : undefined}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
