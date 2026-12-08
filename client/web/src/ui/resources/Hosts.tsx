import { usePointMenu } from "../kit/PointMenu";
import { hostMenu } from "./hostMenu";
import { HostDetail } from "./HostDetail";
import { useHostActions } from "./hostActions";
import type { HostCard } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Plus, Server } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  useResources,
  useUser,
  useVisible,
  type Layout,
} from "../../app/hooks";
import { go } from "../../app/router";
import { resources } from "../../core/resources";
import { KitQuiet } from "../kit";
import { AddHostDialog, agentDenied } from "./ProbeDialogs";
import { ProbeCard } from "./ProbeCard";
import {
  ProbeUpdateBadge,
  ProbeUpdateBar,
  useProbeUpdates,
} from "./ProbeUpdateBar";
import { updatingNow } from "../../core/probe-updates";

const card = (subject: string): HostCard => ({
  subject,
  online: true,
  seen: Date.now(),
  info: {},
});

// 主机 (#167, 探针墙): 每台主机一张探针卡, 网格铺满; 看得见时全部 watch; 点卡片进主机详情页 #/res/hosts/<探针名> (#416)
export function HostsPage({ subject }: { subject?: string; layout: Layout }) {
  const { probes, hosts } = useResources();
  const visible = useVisible();
  const owner = useUser()?.role === "owner";
  const [add, setAdd] = useState(false);
  const menu = usePointMenu();
  const actions = useHostActions(() => go({ name: "res", tab: "hosts" }));
  const on = new Set(probes);
  const run = useProbeUpdates();
  const up = (h: HostCard) =>
    on.has(h.subject) || h.online || updatingNow(run, h.subject);
  const list = useMemo(() => {
    const map = new Map(hosts.map((h) => [h.subject, h]));
    for (const s of probes) if (!map.has(s)) map.set(s, card(s));
    return [...map.values()].sort(
      (a, b) =>
        Number(up(b)) - Number(up(a)) || a.subject.localeCompare(b.subject),
    );
  }, [probes, hosts, run]);
  const key = list.map((h) => h.subject).join("\n");
  useEffect(() => {
    resources.watch(visible ? list.map((h) => h.subject) : []);
    return () => resources.watch([]);
  }, [key, visible]);
  const online = list.filter((h) => up(h)).length;
  const open = subject ? list.find((h) => h.subject === subject) : undefined;
  if (subject)
    return (
      <>
        <HostDetail
          subject={subject}
          h={open}
          online={Boolean(open && up(open))}
          actions={actions.items}
        />
        {actions.node}
      </>
    );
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
          <KitQuiet icon={<Server />}>还没有探针, 点添加主机</KitQuiet>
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
                      <Badge
                        variant="outline"
                        dot="warning"
                        className="self-start"
                      >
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
    </div>
  );
}
