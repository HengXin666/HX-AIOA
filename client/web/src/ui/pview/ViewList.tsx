import type { ViewRow } from "@hx-aioa/protocol";
import { Sparkline } from "@hx/ui/data";
import { Badge } from "@hx/ui/ui/badge";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@hx/ui/ui/collapsible";
import { Item, ItemContent, ItemDescription, ItemGroup, ItemMeta, ItemTitle, ItemTrigger } from "@hx/ui/ui/item";
import { Switch } from "@hx/ui/ui/switch";
import { ChevronDown, ExternalLink } from "lucide-react";
import { useContext, useEffect, useState } from "react";
import { EXTERNAL } from "../../core/constants";
import { rowOpenable, sparkShape, TONE_DOT, TONE_TEXT } from "../../core/pview-fmt";
import { TONE } from "../overview/parts";
import { ActCtx, ActionButton, TimeText } from "./ctx";
import { Nodes } from "./nodes";

export const MUTED = "text-xs text-muted-foreground";
const SPARK_OPEN_H = 64;
// 次行是拿来比较的一行 (史低 / 目标), 两行内不截断
const SUB_LINES = 2;

/** 展开箭头: 行与分组头共用。 */
export const Chevron = ({ open }: { open: boolean }) => <ChevronDown aria-hidden className={`size-3.5 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} />;

function Toggle({ r }: { r: ViewRow }) {
  const act = useContext(ActCtx);
  const [on, setOn] = useState(r.toggle!.on);
  useEffect(() => setOn(r.toggle!.on), [r.toggle]);
  const flip = async (v: boolean) => {
    setOn(v);
    if (!(await act(r.toggle!.action, { on: v }))) setOn(!v);
  };
  return (
    <label className={`flex items-center gap-1.5 ${MUTED}`}>
      <Switch size="sm" checked={on} onCheckedChange={(v) => void flip(v)} />
      {r.toggle!.action.label}
    </label>
  );
}

/** 点开后: 整宽走势, 变化与更新时刻, 来源, 详情, 报价链接, 开关与操作。 */
function Open({ r }: { r: ViewRow }) {
  const spark = r.spark ?? [];
  const color = spark.length > 1 && spark.at(-1)! < spark[0]! ? TONE.success : TONE.primary;
  return (
    <div className="flex min-w-0 flex-col gap-2 px-2 pb-3">
      {spark.length > 1 && <Sparkline values={sparkShape(spark)} color={color} height={SPARK_OPEN_H} animate={false} />}
      <div className={`flex flex-wrap gap-x-3 gap-y-0.5 tabular-nums ${MUTED}`}>
        {r.delta && <span className={TONE_TEXT[r.delta.tone ?? "muted"]}>{r.delta.text}</span>}
        {r.time && (
          <span>
            {r.time.label ?? ""}
            <TimeText t={r.time} />
          </span>
        )}
        {r.note && r.subtitle && <span>{r.subtitle}</span>}
      </div>
      {!!r.detail?.length && <Nodes nodes={r.detail} />}
      {!!r.links?.length && (
        <ItemGroup size="sm" className="-mx-2">
          {r.links.map((l, i) => (
            <Item key={`${l.url}-${i}`} asChild size="sm">
              <a href={l.url} {...EXTERNAL} title={l.label}>
                <ItemContent>
                  <ItemTitle className="font-normal">{l.label}</ItemTitle>
                </ItemContent>
                <ItemMeta>
                  <ExternalLink className="size-3.5" />
                </ItemMeta>
              </a>
            </Item>
          ))}
        </ItemGroup>
      )}
      {(r.toggle || !!r.actions?.length) && (
        <div className="flex flex-wrap items-center gap-2">
          {r.toggle && <Toggle r={r} />}
          {r.actions?.map((a, i) => (
            <ActionButton key={`${a.call}-${i}`} a={a} size="xs" />
          ))}
        </div>
      )}
    </div>
  );
}

/** 一行 (总览列表同款 Item): 收起只有名称, 次行 (note, 没有才 subtitle), 右侧当前值与标签; 其余点开看。 */
function Row({ r }: { r: ViewRow }) {
  const [open, setOpen] = useState(false);
  const can = rowOpenable(r);
  const sub = r.note ?? r.subtitle;
  return (
    <Collapsible open={open} onOpenChange={setOpen} className={`min-w-0 ${r.dim ? "opacity-60" : ""}`}>
      <Item className="items-start">
        <ItemContent>
          <ItemTitle title={r.title}>
            {can ? (
              <CollapsibleTrigger asChild>
                <ItemTrigger>{r.title}</ItemTrigger>
              </CollapsibleTrigger>
            ) : (
              r.title
            )}
          </ItemTitle>
          {sub && <ItemDescription lines={SUB_LINES}>{sub}</ItemDescription>}
        </ItemContent>
        <ItemMeta>
          <span className="flex items-center gap-1">
            <span className={`font-mono text-sm font-semibold tabular-nums ${r.value ? TONE_TEXT[r.tone ?? "default"] || "text-foreground" : ""}`}>{r.value ?? "-"}</span>
            {can && <Chevron open={open} />}
          </span>
          {r.badges?.map((b, i) => (
            <Badge key={`${b.text}-${i}`} variant="outline" dot={TONE_DOT[b.tone ?? "muted"]}>
              {b.text}
            </Badge>
          ))}
        </ItemMeta>
      </Item>
      <CollapsibleContent>
        <Open r={r} />
      </CollapsibleContent>
    </Collapsible>
  );
}

/** 列表: 一组 Item, 与总览 "需要我" 一样贴着卡片内边; 宽窄同一种排法。 */
export function ViewList({ rows, empty, inset = true }: { rows: ViewRow[]; empty?: string; inset?: boolean }) {
  if (!rows.length) return <p className={`py-3 ${MUTED}`}>{empty ?? "暂无"}</p>;
  return (
    <ItemGroup className={inset ? "-mx-2" : undefined}>
      {rows.map((r) => (
        <Row key={r.id} r={r} />
      ))}
    </ItemGroup>
  );
}
