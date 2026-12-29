import { useKitMenu } from "../kit/KitMenu";
import { hostMenu } from "./hostMenu";
import { HostDetail } from "./HostDetail";
import { useHostActions } from "./hostActions";
import type { HostCard } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Plus, Server } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  useResources,
  useUser,
  useVisible,
  type Layout,
} from "../../app/hooks";
import { go, href } from "../../app/router";
import { resources } from "../../core/resources";
import { KitQuiet } from "../kit";
import { AddHostDialog, agentDenied } from "./ProbeDialogs";
import { HostBoard } from "./HostBoard";
import { HostSortBar } from "./HostSortBar";
import { HostWall } from "./HostWall";
import { useWallVals } from "./host-parts";
import { appearance, HOST_LOOK_DEFAULT, useHostLook } from "../../core/appearance";
import { useHostFilter } from "./host-filter";
import { wallView, type AlertField } from "./host-model";
import { useLoc } from "../../app/router";
import { SearchX } from "lucide-react";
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

// 详情页第三段: 从告警标点进来时定位的那张走势 (#/res/hosts/<探针名>/disk)
const FOCUS: readonly AlertField[] = ["cpu", "mem", "disk", "temp"];

// 主机 (#167, 探针墙; #34257 按 dstatus 首页图重写): 顶部 节点情况 / 网络情况 + 筛选胶囊, 排序条, 下面卡片网格 (默认) 或列表; 看得见时全部 watch; 点卡片进主机详情页 #/res/hosts/<探针名> (#416)
export function HostsPage({ subject }: { subject?: string; layout: Layout }) {
  const { probes, hosts } = useResources();
  const visible = useVisible();
  const owner = useUser()?.role === "owner";
  const [add, setAdd] = useState(false);
  const menu = useKitMenu();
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
  const look = useHostLook();
  const valuesOf = useWallVals(list);
  const query = useHostFilter();
  const loc = useLoc();
  const [live, setLive] = useLiveSort();
  const fresh = wallView(list, up, valuesOf, query);
  // 实时排序关着 (默认, 同 dstatus): 顺序只在换排序 / 筛选 / 搜索或主机增减时排一次, 读数变了卡片不跳; 筛进筛出照最新读数
  const snap = useRef<{ key: string; order: Map<string, number> }>(null);
  const sortKey = [query.filter, query.sort, query.dir, query.q, key].join("\n");
  if (live || !snap.current || snap.current.key !== sortKey) snap.current = { key: sortKey, order: new Map(fresh.map((h, i) => [h.subject, i])) };
  const order = snap.current.order;
  const shown = live ? fresh : [...fresh].sort((a, b) => (order.get(a.subject) ?? Infinity) - (order.get(b.subject) ?? Infinity));
  const open = subject ? list.find((h) => h.subject === subject) : undefined;
  if (subject)
    return (
      <>
        <HostDetail
          subject={subject}
          h={open}
          online={Boolean(open && up(open))}
          actions={actions.items}
          focus={FOCUS.includes(loc.path[2] as AlertField) ? (loc.path[2] as AlertField) : undefined}
        />
        {actions.node}
      </>
    );
  return (
    <div className="h-full w-full overflow-y-auto">
      <div className="flex w-full flex-col gap-4 p-4 md:p-6 3xl:px-8">
        <HostBoard
          list={list}
          isOnline={up}
          valuesOf={valuesOf}
          query={query}
          extra={
            owner && (
              <Button size="sm" variant="outline" onClick={() => setAdd(true)}>
                <Plus />
                添加主机
              </Button>
            )
          }
        />
        {owner && <ProbeUpdateBar hosts={list} isOnline={(h) => up(h)} />}
        {!list.length && (
          <KitQuiet icon={<Server />}>还没有探针, 点添加主机</KitQuiet>
        )}
        {list.length > 0 && !shown.length && (
          <KitQuiet icon={<SearchX />}>没有符合筛选的主机, 点上面的 全部 看所有主机</KitQuiet>
        )}
        {list.length > 0 && (
          <HostSortBar
            query={query}
            live={live}
            onLive={setLive}
            look={look}
            onLook={(v) => appearance.set({ hosts: v === HOST_LOOK_DEFAULT ? null : v })}
            shown={shown.length}
            total={list.length}
          />
        )}
        {shown.length > 0 && (
          <HostWall
            look={look}
            list={shown}
            isOnline={up}
            valuesOf={valuesOf}
            hrefOf={(h) => href({ name: "res", tab: "hosts", id: h.subject })}
            onMenu={(h) =>
              menu.open(() => [
                ...hostMenu(h, owner ? () => setAdd(true) : undefined),
                ...actions.items(h, up(h)),
              ])
            }
            cardExtra={(h): ReactNode => (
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
            )}
          />
        )}
      </div>
      <AddHostDialog open={add} onOpenChange={setAdd} />
      {menu.node}
      {actions.node}
    </div>
  );
}

// 实时排序开关存本机 (默认关)
const LIVE_KEY = "aioa:hosts-live-sort";
function useLiveSort(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => localStorage.getItem(LIVE_KEY) === "1");
  return [
    on,
    (v) => {
      localStorage.setItem(LIVE_KEY, v ? "1" : "0");
      setOn(v);
    },
  ];
}
