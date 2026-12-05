import type { Severity } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@hx/ui/ui/popover";
import { Bell as BellIcon, CheckCheck } from "lucide-react";
import { link } from "../../app/router";
import type { BellModel, BellTab, CollabItem, DataItem } from "../../core/bell-model";
import { stripBadge, type StripRow } from "../../core/data-strip-model";
import { seen } from "../../core/seen";
import { ago } from "../chat/agent-status";
import { KitQuiet, KitRow, KitRowGroup, KitSection, KitTabs, type KitBadge } from "../kit";
import { CountBadge } from "../shell/nav";
import { DataStrip } from "./DataStrip";
import { setBellTab, useBell, useBellTab } from "./use-bell";
import { useDataStrip } from "./use-data-strip";

// 铃铛 (#270): 顶栏右上, 弹层两道 协作 | 数据; 角标只计协作未处理与数据里没确认的 critical; 数据道先是每个来源一行的小看板 (#426), 再是未处理事件
const TAB_TITLE: Record<BellTab, string> = { collab: "协作", data: "数据" };
const SEVERITY_BADGE: Partial<Record<Severity, KitBadge>> = { critical: { text: "严重", tone: "danger" }, warning: { text: "警告", tone: "warning" } };
const OPEN_CHAT = "看会话";
const FIRST: BellTab = "collab";

export function Bell() {
  const tab = useBellTab();
  const model = useBell();
  const strip = useDataStrip(tab !== null, model.events);
  return <BellView model={model} strip={strip} tab={tab} onTab={setBellTab} />;
}

export function BellView({ model, strip, tab, onTab }: { model: BellModel; strip: StripRow[]; tab: BellTab | null; onTab: (t: BellTab | null) => void }) {
  const dataCount = stripBadge(strip);
  return (
    <Popover open={tab !== null} onOpenChange={(o) => onTab(o ? FIRST : null)}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={model.count ? `铃铛, ${model.count} 条` : "铃铛"}>
          <BellIcon />
          {model.count > 0 && <CountBadge c={{ n: model.count, tone: "danger" }} />}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-[70vh] w-[30rem] overflow-y-auto p-3">
        <KitTabs
          value={tab ?? FIRST}
          onChange={(id) => onTab(id as BellTab)}
          items={[
            { id: FIRST, title: TAB_TITLE.collab, badge: model.collab.length || undefined, content: <Collab items={model.collab} /> },
            { id: "data", title: TAB_TITLE.data, badge: dataCount || undefined, content: <Data strip={strip} groups={model.data} /> },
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
        <KitRow
          key={`${it.kind}:${it.id}`}
          title={it.title}
          sub={it.meta}
          value={ago(it.ts)}
          tone="muted"
          open={it.kind === "task" ? go(link("overview")) : it.channel ? go(link("chat", it.channel)) : undefined}
        />
      ))}
    </KitRowGroup>
  );
}

function Data({ strip, groups }: { strip: StripRow[]; groups: BellModel["data"] }) {
  return (
    <div className="flex flex-col gap-3">
      <KitSection title="来源">
        <DataStrip rows={strip} />
      </KitSection>
      {groups.length > 0 && (
        <KitSection title="未处理事件">
          <KitRowGroup>
            {groups.flatMap((g) => g.items).map((d) => (
              <DataRow key={d.id} d={d} />
            ))}
          </KitRowGroup>
        </KitSection>
      )}
    </div>
  );
}

function DataRow({ d }: { d: DataItem }) {
  const badge = SEVERITY_BADGE[d.severity];
  const acts =
    d.ids.length || d.channel ? (
      <div className="flex gap-2">
        {d.channel && go(link("chat", d.channel))}
        {d.ids.length > 0 && (
          <Button size="xs" variant="ghost" onClick={() => seen.mark(d.ids)}>
            确认
          </Button>
        )}
      </div>
    ) : undefined;
  return <KitRow title={d.title} sub={d.sub || d.group} value={ago(d.ts)} tone="muted" badges={badge ? [badge] : undefined} open={acts} />;
}
