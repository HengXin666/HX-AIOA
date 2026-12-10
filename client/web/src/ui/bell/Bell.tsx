import { projectOfChat } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@hx/ui/ui/popover";
import { Bell as BellIcon, CheckCheck } from "lucide-react";
import { useMemo } from "react";
import { link } from "../../app/router";
import { bellTotal, dataLane, type BellModel, type BellTab, type CollabItem, type DataLane } from "../../core/bell-model";
import { placeIndex, useProjects } from "../../core/projects";
import { ago } from "../chat/agent-status";
import { KitQuiet, KitRow, KitRowGroup, KitTabs } from "../kit";
import { CountBadge } from "../shell/nav";
import { BellData } from "./BellData";
import { setBellTab, useBell, useBellTab } from "./use-bell";

// 铃铛 (#270): 顶栏右上, 弹层两道 协作 | 数据; 角标只计协作未处理与数据里没确认的 critical; 数据道是总览 (#582)
const TAB_TITLE: Record<BellTab, string> = { collab: "协作", data: "数据" };
const OPEN_CHAT = "看会话";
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
      <PopoverContent align="end" className={`max-h-[70vh] ${WIDTH[tab ?? FIRST]} overflow-y-auto p-3`}>
        <KitTabs
          value={tab ?? FIRST}
          onChange={(id) => onTab(id as BellTab)}
          items={[
            { id: FIRST, title: TAB_TITLE.collab, badge: model.collab.length || undefined, content: <Collab items={model.collab} /> },
            { id: "data", title: TAB_TITLE.data, badge: lane.badge || undefined, content: <BellData lane={lane} onDone={() => onTab(null, true)} /> },
          ]}
        />
      </PopoverContent>
    </Popover>
  );
}

const go = (href: string) => (
  <Button asChild size="xs" variant="outline">
    <a href={href}>{OPEN_CHAT}</a>
  </Button>
);

function Collab({ items }: { items: CollabItem[] }) {
  if (!items.length)
    return (
      <KitQuiet icon={<CheckCheck />} tone="success">
        没有等你回应的事
      </KitQuiet>
    );
  return (
    <KitRowGroup>
      {items.map((it) => (
        <KitRow key={`${it.kind}:${it.id}`} title={it.title} sub={it.meta} value={ago(it.ts)} tone="muted" open={it.kind === "task" ? go(link("overview")) : it.channel ? go(link("chat", it.channel)) : undefined} />
      ))}
    </KitRowGroup>
  );
}
