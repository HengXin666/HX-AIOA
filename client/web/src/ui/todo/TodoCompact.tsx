import { Button } from "@hx/ui/ui/button";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { nav } from "../../app/router";
import { todos } from "../../core/todos";
import { useTodoDetail, useTodos } from "./actions";
import { areasOf, areaOf } from "./model";
import { TodoLine, useNow } from "./TodoLine";
import { finished, forest, TodoIndex, uid } from "./tree";
import { KitLoading, KitQuiet } from "../kit";

const DEFAULT_LIMIT = 8;
const ALL = "";

/**
 * 工作台面板里的待办 (对照安卓 TodoCompact): 本账号全部群, 按分区切换, 截止近的在前, 不带子项 (标上级与进度);
 * "打开看板" 进整页看板。
 */
export function TodoCompact({ limit = DEFAULT_LIMIT, board }: { limit?: number; board: string }) {
  const all = useTodos();
  const now = useNow();
  const [area, setArea] = useState(ALL);
  const [open, , detail] = useTodoDetail((ch, seq) => nav("chat", ch, String(seq)));
  const live = all.filter((t) => !finished(t));
  const shown = live.filter((t) => area === ALL || areaOf(t) === area).sort((a, b) => (a.due ?? Infinity) - (b.due ?? Infinity) || a.prio - b.prio || b.created - a.created);
  const index = new TodoIndex(all);
  const nodes = forest(shown.slice(0, limit), all, index).flatMap(function flat(n): typeof n[] {
    return [{ ...n, kids: [] }, ...n.kids.flatMap(flat)];
  });
  const areas = areasOf(live).filter((a) => live.some((t) => areaOf(t) === a));
  return (
    <div className="flex min-w-0 flex-col gap-1">
      {areas.length > 1 && (
        <div className="flex flex-wrap gap-1">
          {[ALL, ...areas].map((a) => (
            <Button key={a || "all"} size="xs" variant={area === a ? "secondary" : "ghost"} onClick={() => setArea(a)}>
              {a || "全部"}
            </Button>
          ))}
        </div>
      )}
      {nodes.map((n) => (
        <TodoLine key={uid(n.t)} n={n} open={open} opts={{ showGroup: true }} now={now} />
      ))}
      {!nodes.length && (todos.loaded ? <KitQuiet>没有未完成的待办</KitQuiet> : <KitLoading rows={2} />)}
      <Button asChild size="xs" variant="ghost" className="self-start">
        <a href={board}>
          打开看板 ({live.length})
          <ChevronRight />
        </a>
      </Button>
      {detail}
    </div>
  );
}
