import type { Severity } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@hx/ui/ui/popover";
import { Bell as BellIcon, CheckCheck } from "lucide-react";
import { link } from "../../app/router";
import type { BellModel, BellTab, CollabItem, DataItem } from "../../core/bell-model";
import { seen } from "../../core/seen";
import { ago } from "../chat/agent-status";
import { KitQuiet, KitRow, KitRowGroup, KitSection, KitStats, KitTabs, type KitBadge, type KitTone } from "../kit";
import { CountBadge } from "../shell/nav";
import { setBellTab, useBell, useBellTab } from "./use-bell";

// 铃铛 (#270): 顶栏右上, 弹层两道 协作 | 数据; 角标只计协作未处理与数据里没确认的 critical
const TAB_TITLE: Record<BellTab, string> = { collab: "协作", data: "数据" };
const SEVERITY_TONE: Record<Severity, KitTone> = { critical: "danger", warning: "warning", normal: "default", info: "muted" };
const SEVERITY_BADGE: Partial<Record<Severity, KitBadge>> = { critical: { text: "严重", tone: "danger" }, warning: { text: "警告", tone: "warning" } };
const OPEN_CHAT = "看会话";
const FIRST: BellTab = "collab";

export function Bell() {
  const tab = useBellTab();
  const model = useBell(tab !== null);
  return <BellView model={model} tab={tab} onTab={setBellTab} />;
}

export function BellView({ model, tab, onTab }: { model: BellModel; tab: BellTab | null; onTab: (t: BellTab | null) => void }) {
  const dataCount = model.data.reduce((n, g) => n + g.items.length, 0);
  return (
    <Popover open={tab !== null} onOpenChange={(o) => onTab(o ? FIRST : null)}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={model.count ? `铃铛, ${model.count} 条` : "铃铛"}>
          <BellIcon />
          {model.count > 0 && <CountBadge c={{ n: model.count, tone: "danger" }} />}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="max-h-[70vh] w-96 overflow-y-auto p-3">
        <KitTabs
          value={tab ?? FIRST}
          onChange={(id) => onTab(id as BellTab)}
          items={[
            { id: FIRST, title: TAB_TITLE.collab, badge: model.collab.length || undefined, content: <Collab items={model.collab} /> },
            { id: "data", title: TAB_TITLE.data, badge: dataCount || undefined, content: <Data groups={model.data} /> },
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

function Data({ groups }: { groups: BellModel["data"] }) {
  if (!groups.length) return <KitQuiet>还没有数据</KitQuiet>;
  return (
    <div className="flex flex-col gap-3">
      {groups.map((g) => (
        <KitSection key={g.group} title={g.group}>
          <Group items={g.items} />
        </KitSection>
      ))}
    </div>
  );
}

// 一个来源: 指标是看板 (每个指标的最新值一格), 事件与报告一条一行
function Group({ items }: { items: DataItem[] }) {
  const metrics = items.filter((d) => d.value !== undefined);
  const rows = items.filter((d) => d.value === undefined);
  return (
    <>
      {metrics.length > 0 && <KitStats items={metrics.map((d) => ({ label: d.title, value: d.value, tone: SEVERITY_TONE[d.severity] }))} />}
      {rows.length > 0 && (
        <KitRowGroup>
          {rows.map((d) => (
            <DataRow key={d.id} d={d} />
          ))}
        </KitRowGroup>
      )}
    </>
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
  return <KitRow title={d.title} sub={d.sub || undefined} value={ago(d.ts)} tone="muted" badges={badge ? [badge] : undefined} open={acts} />;
}
