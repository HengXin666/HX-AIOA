import type { Todo } from "../../core/todos";
import { TodoTreeRows, useNow } from "./TodoLine";
import { forest, TodoIndex, uid } from "./tree";
import { useState } from "react";

/** 一个群里每条消息生出来的待办 (src 指向消息 seq), 消息列表一次算好。 */
export function todosBySrc(all: Todo[], channel: string): Map<number, Todo[]> {
  const m = new Map<number, Todo[]>();
  for (const t of all) if (t.channel === channel && t.src) m.set(t.src, [...(m.get(t.src) ?? []), t]);
  return m;
}

/**
 * 主人那条消息下面挂它生出来的待办 (对照安卓 TodoChips, #122): 与看板同一种行, 点开是详情;
 * 父项也来自这条消息时只画父项 (子项在它下面)。整理员的回复里不写 id, 想看哪条直接点这里。
 */
export function TodoChips({ rows, all, mine, open }: { rows: Todo[]; all: Todo[]; mine: boolean; open: (t: Todo) => void }) {
  const now = useNow();
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const nodes = forest(rows, all, new TodoIndex(all)).map((n) => ({ ...n, above: undefined }));
  const toggle = (k: string) => setClosed((s) => (s.has(k) ? new Set([...s].filter((x) => x !== k)) : new Set([...s, k])));
  return (
    <div className={`flex ${mine ? "justify-end pr-10" : "pl-10"}`}>
      <div className="w-full max-w-md rounded-xl border border-border bg-card/60 p-1">
        {nodes.map((n) => (
          <TodoTreeRows key={uid(n.t)} n={n} closed={closed} toggle={toggle} open={open} opts={{ showRepo: true }} now={now} />
        ))}
      </div>
    </div>
  );
}
