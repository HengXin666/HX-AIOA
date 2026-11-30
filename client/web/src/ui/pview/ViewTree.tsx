import type { ViewTreeNode } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { TONE_DOT, TONE_TEXT, treeOpen } from "../../core/pview-fmt";
import { TimeText } from "./ctx";
import { ViewList } from "./ViewList";

const MUTED = "text-xs text-muted-foreground";
const INDENT_REM = 1;

function Group({ g, level, open, flip }: { g: ViewTreeNode; level: number; open: Set<string>; flip: (id: string) => void }) {
  const on = open.has(g.id);
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div
        role="button"
        tabIndex={0}
        aria-expanded={on}
        className="flex min-w-0 cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 rounded-md px-2 py-1.5 transition-colors hover:bg-muted/40"
        style={{ paddingLeft: `${(level - 1) * INDENT_REM + 0.5}rem` }}
        onClick={() => flip(g.id)}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), flip(g.id))}
      >
        <ChevronRight className={`size-3.5 shrink-0 text-muted-foreground transition-transform ${on ? "rotate-90" : ""}`} />
        <span className="min-w-0 truncate text-sm font-medium">{g.title}</span>
        {g.badges?.map((b, i) => (
          <Badge key={`${b.text}-${i}`} variant="outline" dot={TONE_DOT[b.tone ?? "muted"]}>
            {b.text}
          </Badge>
        ))}
        <span className={`ml-auto flex flex-wrap gap-x-3 tabular-nums ${MUTED}`}>
          {g.summary?.map((c, i) => (
            <span key={`${c.label}-${i}`} title={c.hint}>
              {c.label} <span className={TONE_TEXT[c.tone ?? "default"]}>{c.time ? <TimeText t={c.time} /> : (c.value ?? "-")}</span>
            </span>
          ))}
        </span>
      </div>
      {on && (
        <div className="flex min-w-0 flex-col gap-1.5" style={{ paddingLeft: `${level * INDENT_REM}rem` }}>
          {g.children?.map((ch) => <Group key={ch.id} g={ch} level={level + 1} open={open} flip={flip} />)}
          {!!g.rows?.length && <ViewList rows={g.rows} />}
        </div>
      )}
    </div>
  );
}

/** 分组树: 一层层折叠, 组头显示汇总; 展开状态只记在本页, 数据刷新不丢。 */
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
    <div className="flex min-w-0 flex-col gap-1">
      {nodes.map((g) => (
        <Group key={g.id} g={g} level={1} open={open} flip={flip} />
      ))}
    </div>
  );
}
