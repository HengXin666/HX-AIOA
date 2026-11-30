import type { ViewTreeNode } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@hx/ui/ui/collapsible";
import { Item, ItemContent, ItemDescription, ItemGroup, ItemMeta, ItemTitle, ItemTrigger } from "@hx/ui/ui/item";
import { Fragment, useState } from "react";
import { TONE_DOT, TONE_TEXT, treeOpen } from "../../core/pview-fmt";
import { TimeText } from "./ctx";
import { Chevron, MUTED, ViewList } from "./ViewList";

const SEP = " · ";

/** 一组: 组头是一行 Item (汇总在次行, 箭头在右), 点开是缩进的子组与行。 */
function Group({ g, open, flip }: { g: ViewTreeNode; open: Set<string>; flip: (id: string) => void }) {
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
            <ItemDescription className="tabular-nums">
              {g.summary.map((c, i) => (
                <Fragment key={`${c.label}-${i}`}>
                  {i > 0 && SEP}
                  {c.label} <span className={TONE_TEXT[c.tone ?? "default"]}>{c.time ? <TimeText t={c.time} /> : (c.value ?? "-")}</span>
                </Fragment>
              ))}
            </ItemDescription>
          )}
        </ItemContent>
        <ItemMeta className="flex-row items-center">
          {g.badges?.map((b, i) => (
            <Badge key={`${b.text}-${i}`} variant="outline" dot={TONE_DOT[b.tone ?? "muted"]}>
              {b.text}
            </Badge>
          ))}
          <Chevron open={on} />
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
          {!!g.rows?.length && <ViewList rows={g.rows} inset={false} />}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** 分组树: 一组组可折叠的 Item; 展开状态只记在本页, 数据刷新不丢。 */
export function ViewTree({ nodes, empty }: { nodes: ViewTreeNode[]; empty?: string }) {
  const [open, setOpen] = useState<Set<string>>(() => treeOpen(nodes));
  const flip = (id: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  if (!nodes.length) return <p className={`py-3 ${MUTED}`}>{empty ?? "暂无"}</p>;
  return (
    <ItemGroup className="-mx-2">
      {nodes.map((g) => (
        <Group key={g.id} g={g} open={open} flip={flip} />
      ))}
    </ItemGroup>
  );
}
