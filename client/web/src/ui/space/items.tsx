import type {
  BindValue,
  Envelope,
  Item,
  SpaceWithState,
} from "@hx-aioa/protocol";
import { Gauge, Sparkline } from "@hx/ui/data";
import { Button } from "@hx/ui/ui/button";
import { ExternalLink } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { kitToast } from "../kit/feedback";
import { link } from "../../app/router";
import { pressButton } from "../../core/spaces";
import { TODO_PLUGIN } from "@hx-aioa/protocol";
import { TodoCompact } from "../todo/TodoCompact";
import { TodoFlowHost } from "../todo/TodoFlowHost";
import { TODO_BOARD } from "./TodoSpace";
import { ChatItem, TaskItems } from "./tasks";
import { KitLoading, TONE, KitConfirm } from "../kit";

const PluginView = lazy(() => import("../pview/PluginView").then((m) => ({ default: m.PluginView })));

// 工作台组件 (#167): 与安卓 SpaceItems.kt 同一张表; 交互类 (任务卡, 确认, 对话) 见 tasks.tsx, 直接在空间里操作
export const ANY = "*";
// 自带页头的插件界面: 宿主替它画标题与按钮, 面板不再套卡片 (#1160 点子待办)
export const OWN_HEAD: ReadonlySet<string> = new Set([TODO_PLUGIN]);
const LIST_LIMIT = 6;
const PERCENT_MAX = 100;
const KEY_WARN = "warn";
const KEY_CRIT = "crit";
const MUTED = "text-xs text-muted-foreground";

export type Source = {
  values: BindValue[];
  series: Record<string, number[]>;
  events: Envelope[];
  ready: boolean;
};
export const seriesKey = (subject: string, field: string) =>
  `${subject}|${field}`;

const num = (it: Item, k: string) =>
  typeof it.props?.[k] === "number" ? (it.props[k] as number) : undefined;
const str = (it: Item, k: string) =>
  typeof it.props?.[k] === "string" ? (it.props[k] as string) : undefined;
const subjects = (it: Item) =>
  it.bind?.length ? it.bind.map((b) => b.subject) : [ANY];
const fmt = (v: number) =>
  Math.abs(v) >= PERCENT_MAX
    ? Math.round(v).toString()
    : v.toFixed(1).replace(/\.0$/, "");

function level(it: Item, v: number): string {
  const crit = num(it, KEY_CRIT);
  const warn = num(it, KEY_WARN);
  if (crit !== undefined && v >= crit) return TONE.danger;
  if (warn !== undefined && v >= warn) return TONE.warning;
  return TONE.primary;
}

function valueOf(
  src: Source,
  subject: string,
  field: string,
): BindValue | undefined {
  return src.values.find(
    (v) => (subject === ANY || v.subject === subject) && v.field === field,
  );
}

const Hint = ({ children }: { children: string }) => (
  <p className={`py-3 ${MUTED}`}>{children}</p>
);

export function ItemView({
  space,
  item,
  src,
}: {
  space: SpaceWithState;
  item: Item;
  src: Source;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {item.title && item.type !== "button" && (
        <span className={MUTED}>{item.title}</span>
      )}
      <Body space={space} item={item} src={src} />
    </div>
  );
}

function Body({
  space,
  item,
  src,
}: {
  space: SpaceWithState;
  item: Item;
  src: Source;
}) {
  switch (item.type) {
    case "value":
    case "sparkline":
    case "line":
      return <Metric item={item} src={src} trend={item.type !== "value"} />;
    case "ring":
      return <Ring item={item} src={src} />;
    case "status_grid":
      return <StatusGrid item={item} src={src} />;
    case "list":
      return <List item={item} src={src} />;
    case "report":
      return <Report item={item} src={src} />;
    case "button":
      return <Press space={space} item={item} />;
    case "todo":
      return (
        <TodoCompact
          limit={Number(item.props?.limit) || undefined}
          board={link("plugins", space.id, TODO_BOARD)}
        />
      );
    case "task_card":
      return <TaskItems item={item} waitingOnly={false} />;
    case "approval":
      return <TaskItems item={item} waitingOnly />;
    case "chat":
      return <ChatItem item={item} />;
    case "plugin_view": {
      const pv = (
        <Suspense fallback={<KitLoading rows={1} />}>
          <PluginView plugin={str(item, "plugin")} view={str(item, "view")} />
        </Suspense>
      );
      return str(item, "plugin") === TODO_PLUGIN ? <TodoFlowHost board={link("plugins", space.id, TODO_BOARD)}>{pv}</TodoFlowHost> : pv;
    }
    case "cloud_agent":
      return <Goto to={link("plugins", space.id)} label="打开云 Agent" />;
    default:
      return <Goto to={link("agent")} label="在 Agent 页处理" />;
  }
}

function Metric({
  item,
  src,
  trend,
}: {
  item: Item;
  src: Source;
  trend: boolean;
}) {
  const binds = item.bind ?? [];
  if (!binds.length) return <Hint>没有绑定数据</Hint>;
  return (
    <div className="flex flex-col gap-2">
      {binds.map((b) => {
        const v = valueOf(src, b.subject, b.field);
        const pts = src.series[seriesKey(b.subject, b.field)] ?? [];
        if (!v)
          return src.ready ? <Hint key={b.subject + b.field}>暂无数据</Hint> : <KitLoading key={b.subject + b.field} rows={1} />;
        const color = level(item, v.value);
        return (
          <div key={b.subject + b.field} className="flex flex-col gap-1">
            <div className="flex items-baseline gap-1.5">
              <span
                className="font-mono text-2xl font-semibold tabular-nums"
                style={{ color }}
              >
                {fmt(v.value)}
              </span>
              <span className={MUTED}>{str(item, "unit") ?? v.unit ?? ""}</span>
              <span className={`ml-auto truncate ${MUTED}`}>
                {str(item, "label") ?? b.subject}
              </span>
            </div>
            {trend && pts.length > 1 && (
              <Sparkline
                values={pts}
                color={color}
                height={item.type === "line" ? 64 : 28}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

function Ring({ item, src }: { item: Item; src: Source }) {
  const b = item.bind?.[0];
  const v = b && valueOf(src, b.subject, b.field);
  if (!b || !v) return src.ready ? <Hint>暂无数据</Hint> : <KitLoading rows={1} />;
  const max = num(item, "max") ?? PERCENT_MAX;
  return (
    <Gauge
      value={Math.min(max, Math.max(0, v.value))}
      max={max}
      format={(x: number) => `${fmt(x)}${str(item, "unit") ?? v.unit ?? ""}`}
    />
  );
}

function StatusGrid({ item, src }: { item: Item; src: Source }) {
  const binds = item.bind ?? [];
  return (
    <div className="grid grid-cols-2 gap-1.5">
      {binds.map((b) => {
        const v = valueOf(src, b.subject, b.field);
        const color = v ? level(item, v.value) : TONE.muted;
        return (
          <div
            key={b.subject + b.field}
            className="flex items-center gap-2 rounded-md bg-muted/50 px-2 py-1.5 text-xs"
          >
            <span
              className="size-2 shrink-0 rounded-[2px]"
              style={{ background: color }}
            />
            <span className="min-w-0 flex-1 truncate">{b.subject}</span>
            <span className="font-mono tabular-nums text-muted-foreground">
              {v ? fmt(v.value) : "-"}
            </span>
          </div>
        );
      })}
    </div>
  );
}

const ofSubject = (it: Item, e: Envelope) => {
  const s = subjects(it);
  return s.includes(ANY) || (e.subject !== undefined && s.includes(e.subject));
};

function List({ item, src }: { item: Item; src: Source }) {
  const rows = src.events
    .filter((e) => e.kind === "event" && ofSubject(item, e))
    .slice(0, num(item, "limit") ?? LIST_LIMIT);
  if (!rows.length) return src.ready ? <Hint>暂无内容</Hint> : <KitLoading rows={1} />;
  return (
    <ul className="flex flex-col divide-y divide-border">
      {rows.map((e) =>
        e.kind === "event" ? (
          <li key={e.id} className="flex flex-col gap-0.5 py-1.5">
            <span className="truncate text-sm">{e.data.title}</span>
            {e.data.summary && (
              <span className={`line-clamp-2 ${MUTED}`}>{e.data.summary}</span>
            )}
          </li>
        ) : null,
      )}
    </ul>
  );
}

function Report({ item, src }: { item: Item; src: Source }) {
  const r = src.events.find((e) => e.kind === "report" && ofSubject(item, e));
  if (!r || r.kind !== "report")
    return src.ready ? <Hint>还没有报告</Hint> : <KitLoading rows={1} />;
  return (
    <div className="flex flex-col gap-1">
      <span className="text-sm font-semibold">{r.data.title}</span>
      {r.data.period && <span className={MUTED}>{r.data.period}</span>}
      {r.data.summary && (
        <p className="line-clamp-6 text-sm text-muted-foreground">
          {r.data.summary}
        </p>
      )}
    </div>
  );
}

function Press({ space, item }: { space: SpaceWithState; item: Item }) {
  const [ask, setAsk] = useState(false);
  const a = item.action;
  if (!a) return <p className="text-xs text-destructive">按钮缺少 action</p>;
  const label = str(item, "label") ?? item.title ?? a.command;
  const send = (danger: boolean) => {
    if (pressButton(space.id, item.id, a.command, danger))
      kitToast.success(`已发给 ${a.agent}`);
  };
  return (
    <>
      <Button
        size="sm"
        variant={a.danger ? "destructive" : "default"}
        onClick={() => (a.danger ? setAsk(true) : send(false))}
      >
        {label}
      </Button>
      {ask && (
        <KitConfirm
          open
          onOpenChange={setAsk}
          title={`确认执行 ${label}`}
          description={`${a.agent} 会执行 ${a.command}`}
          action="执行"
          danger
          onConfirm={() => send(true)}
        />
      )}
    </>
  );
}

function Goto({ to, label }: { to: string; label: string }) {
  return (
    <a
      href={to}
      className="flex items-center gap-1 py-2 text-xs text-muted-foreground hover:text-foreground"
    >
      <ExternalLink className="size-3.5" />
      {label}
    </a>
  );
}
