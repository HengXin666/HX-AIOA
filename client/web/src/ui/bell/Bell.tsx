import { projectOfChat } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@hx/ui/ui/popover";
import { Bell as BellIcon, CheckCheck } from "lucide-react";
import { useMemo } from "react";
import { bellTotal, dataLane, type BellModel, type BellTab, type CollabGo, type CollabItem, type DataLane } from "../../core/bell-model";
import { NavLink } from "../../app/nav-link";
import { placeIndex, useProjects } from "../../core/projects";
import { ago } from "../chat/agent-status";
import { KitQuiet, KitRow, KitRowGroup, KitTabs } from "../kit";
import { CountBadge } from "../shell/nav";
import { BellData } from "./BellData";
import { setBellTab, useBell, useBellTab } from "./use-bell";
import { hxRegion } from "../../core/constants";

// 铃铛 (#270): 顶栏右上, 弹层两道 协作 | 数据; 角标只计协作未处理与数据里没确认的 critical; 数据道是总览 (#582)
const TAB_TITLE: Record<BellTab, string> = { collab: "协作", data: "数据" };
// 按钮文案跟着去处走 (#1149)
const GO_LABEL: Record<CollabGo, string> = { chat: "看会话", task: "看任务", open: "打开" };
const FIRST: BellTab = "collab";
// 协作道是一列短行, 保持原宽; 数据道放两台设备并排与总览卡片, 加宽 (#582)
const WIDTH: Record<BellTab, string> = { collab: "w-[30rem]", data: "w-[38rem]" };

export function Bell() {
  const tab = useBellTab();
  const model = useBell();
  const { view, current } = useProjects();
  const lane = useMemo(() => dataLane(model.events, current, (ch) => projectOfChat(ch, placeIndex(view).get(ch))), [model.events, view, current]);
  return <BellView model={model} lane={lane} tab={tab} onTab={setBellTab} />;
}

export function BellView({ model, lane, tab, onTab }: { model: BellModel; lane: DataLane; tab: BellTab | null; onTab: (t: BellTab | null, replace?: boolean) => void }) {
  const count = bellTotal(model, lane);
  return (
    <Popover open={tab !== null} onOpenChange={(o) => onTab(o ? FIRST : null)}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={count ? `铃铛, ${count} 条` : "铃铛"}>
          <BellIcon />
          {count > 0 && <CountBadge c={{ n: count, tone: "danger" }} />}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className={`max-h-[70vh] ${WIDTH[tab ?? FIRST]} overflow-y-auto p-3`} {...hxRegion("popover")}>
        <KitTabs
          value={tab ?? FIRST}
          onChange={(id) => onTab(id as BellTab)}
          items={[
            { id: FIRST, title: TAB_TITLE.collab, badge: model.collab.length || undefined, content: <Collab items={model.collab} onDone={() => onTab(null, true)} /> },
            { id: "data", title: TAB_TITLE.data, badge: lane.badge || undefined, content: <BellData lane={lane} onDone={() => onTab(null, true)} /> },
          ]}
        />
      </PopoverContent>
    </Popover>
  );
}

// 去处是真链接 (#856), 左键在本页打开时顺手关弹层, 同数据道
const go = (it: CollabItem, onDone: () => void) =>
  it.href ? (
    <Button asChild size="xs" variant="outline">
      <NavLink href={it.href} newTab={it.open?.to === "url"} onNav={onDone}>
        {GO_LABEL[it.go]}
      </NavLink>
    </Button>
  ) : undefined;

function Collab({ items, onDone }: { items: CollabItem[]; onDone: () => void }) {
  if (!items.length)
    return (
      <KitQuiet icon={<CheckCheck />} tone="success">
        没有等你回应的事
      </KitQuiet>
    );
  return (
    <KitRowGroup>
      {items.map((it) => (
        <KitRow key={`${it.kind}:${it.id}`} title={it.title} sub={it.meta} value={ago(it.ts)} tone="muted" open={go(it, onDone)} />
      ))}
    </KitRowGroup>
  );
}
