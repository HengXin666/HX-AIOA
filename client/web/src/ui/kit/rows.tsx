import { Badge } from "@hx/ui/ui/badge";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@hx/ui/ui/collapsible";
import { Item, ItemContent, ItemDescription, ItemGroup, ItemMeta, ItemTitle, ItemTrigger } from "@hx/ui/ui/item";
import { useState, type ReactNode } from "react";
import { KitChevron } from "./block";
import { KitFacts, type KitCell } from "./data";
import { KIT_BADGE, KIT_TEXT, type KitTone } from "./tone";

// 列表件 (#214): 一组行, 一行, 分组树; 总览 "需要我", 设置, 插件界面同一种排法 (收起只给关键信息, 其余点开)
const MUTED = "text-xs text-muted-foreground";
// 次行是拿来比较的一行 (史低 / 目标), 两行内不截断
const SUB_LINES = 2;

export type KitBadge = { text: string; tone?: KitTone; live?: boolean };

function Badges({ items }: { items?: KitBadge[] }) {
  return items?.map((b, i) => (
    <Badge key={`${b.text}-${i}`} variant="outline" dot={KIT_BADGE[b.tone ?? "muted"]} live={b.live}>
      {b.text}
    </Badge>
  ));
}

/** 一组行: 贴着卡片内边; 没有行时给一句空态。 */
export function KitRowGroup({ empty, inset = true, children }: { empty?: ReactNode; inset?: boolean; children?: ReactNode[] }) {
  if (!children?.length) return <p className={`py-3 ${MUTED}`}>{empty ?? "暂无"}</p>;
  return <ItemGroup className={inset ? "-mx-2" : undefined}>{children}</ItemGroup>;
}

/** 一行: 名称, 次行 (或一排小事实), 右侧当前值与标签; open 给了就能点开看详情。 */
export function KitRow({
  title,
  sub,
  facts,
  value,
  tone,
  badges,
  dim,
  open,
}: {
  title: string;
  sub?: ReactNode;
  facts?: KitCell[];
  value?: ReactNode;
  tone?: KitTone;
  badges?: KitBadge[];
  dim?: boolean;
  open?: ReactNode;
}) {
  const [on, setOn] = useState(false);
  const can = open !== undefined && open !== null && open !== false;
  return (
    <Collapsible open={on} onOpenChange={setOn} className={`min-w-0 ${dim ? "opacity-60" : ""}`}>
      <Item className="items-start">
        <ItemContent>
          <ItemTitle title={title}>
            {can ? (
              <CollapsibleTrigger asChild>
                <ItemTrigger>{title}</ItemTrigger>
              </CollapsibleTrigger>
            ) : (
              title
            )}
          </ItemTitle>
          {sub && <ItemDescription lines={SUB_LINES}>{sub}</ItemDescription>}
          {!!facts?.length && (
            <ItemDescription lines={SUB_LINES}>
              <KitFacts items={facts} inline />
            </ItemDescription>
          )}
        </ItemContent>
        <ItemMeta>
          <span className="flex items-center gap-1">
            <span className={`font-mono text-sm font-semibold tabular-nums ${value !== undefined ? KIT_TEXT[tone ?? "default"] || "text-foreground" : ""}`}>{value ?? "-"}</span>
            {can && <KitChevron open={on} />}
          </span>
          <Badges items={badges} />
        </ItemMeta>
      </Item>
      {can && <CollapsibleContent>{open}</CollapsibleContent>}
    </Collapsible>
  );
}

export type KitTreeGroup = { id: string; title: string; summary?: KitCell[]; badges?: KitBadge[]; children?: KitTreeGroup[]; rows?: ReactNode; open?: boolean };

function initial(gs: KitTreeGroup[], level = 1, out = new Set<string>()): Set<string> {
  for (const g of gs) {
    if (g.open ?? level === 1) out.add(g.id);
    if (g.children) initial(g.children, level + 1, out);
  }
  return out;
}

function Group({ g, open, flip }: { g: KitTreeGroup; open: Set<string>; flip: (id: string) => void }) {
  const on = open.has(g.id);
  return (
    <Collapsible open={on} onOpenChange={() => flip(g.id)} className="min-w-0">
      <Item>
        <ItemContent>
          <ItemTitle>
            <CollapsibleTrigger asChild>
              <ItemTrigger>{g.title}</ItemTrigger>
            </CollapsibleTrigger>
          </ItemTitle>
          {!!g.summary?.length && (
            <ItemDescription>
              <KitFacts items={g.summary} inline />
            </ItemDescription>
          )}
        </ItemContent>
        <ItemMeta className="flex-row items-center">
          <Badges items={g.badges} />
          <KitChevron open={on} />
        </ItemMeta>
      </Item>
      <CollapsibleContent>
        <div className="flex min-w-0 flex-col pl-4">
          {!!g.children?.length && (
            <ItemGroup>
              {g.children.map((ch) => (
                <Group key={ch.id} g={ch} open={open} flip={flip} />
              ))}
            </ItemGroup>
          )}
          {g.rows}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** 分组树: 组头也是一行 (汇总在次行), 点开是缩进的子组与行; 展开状态只记在本页, 数据刷新不丢。 */
export function KitTree({ groups, empty }: { groups: KitTreeGroup[]; empty?: ReactNode }) {
  const [open, setOpen] = useState<Set<string>>(() => initial(groups));
  const flip = (id: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  if (!groups.length) return <p className={`py-3 ${MUTED}`}>{empty ?? "暂无"}</p>;
  return (
    <ItemGroup className="-mx-2">
      {groups.map((g) => (
        <Group key={g.id} g={g} open={open} flip={flip} />
      ))}
    </ItemGroup>
  );
}
