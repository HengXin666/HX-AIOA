import { projectOfChat } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@hx/ui/ui/popover";
import { Bell as BellIcon } from "lucide-react";
import { useMemo } from "react";
import { dataLane, type BellModel, type BellTab, type DataLane } from "../../core/bell-model";
import { placeIndex, useProjects } from "../../core/projects";
import { CountBadge } from "../shell/nav";
import { BellData } from "./BellData";
import { setBellTab, useBell, useBellTab } from "./use-bell";
import { hxRegion } from "../../core/constants";

// 铃铛 (#270): 顶栏右上, 只放数据道 (总览, #582); 协作道 (等我回答的任务, 需要我事件, @我) 并进侧栏顶部 "需要我" 一处 (#2426), 铃铛不再画第二份
const FIRST: BellTab = "data";

export function Bell() {
  const tab = useBellTab();
  const model = useBell();
  const { view, current } = useProjects();
  const lane = useMemo(() => dataLane(model.events, current, (ch) => projectOfChat(ch, placeIndex(view).get(ch))), [model.events, view, current]);
  return <BellView model={model} lane={lane} tab={tab} onTab={setBellTab} />;
}

export function BellView({ lane, tab, onTab }: { model: BellModel; lane: DataLane; tab: BellTab | null; onTab: (t: BellTab | null, replace?: boolean) => void }) {
  const count = lane.badge;
  return (
    <Popover open={tab !== null} onOpenChange={(o) => onTab(o ? FIRST : null)}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={count ? `铃铛, ${count} 条` : "铃铛"}>
          <BellIcon />
          {count > 0 && <CountBadge c={{ n: count, tone: "danger" }} />}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-[70vh] w-[38rem] overflow-y-auto p-3" {...hxRegion("popover")}>
        <BellData lane={lane} onDone={() => onTab(null, true)} />
      </PopoverContent>
    </Popover>
  );
}
