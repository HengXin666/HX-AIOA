import { Badge } from "@hx/ui/ui/badge";
import { Checkbox } from "@hx/ui/ui/checkbox";
import { Bell, ChevronRight, CornerDownRight, GitBranch, Repeat, Star } from "lucide-react";
import { useEffect, useState } from "react";
import { chats, titleOf } from "../../core/chats";
import type { Todo } from "../../core/todos";
import { tick } from "./actions";
import { areaOf, countdown, everyText, PRIO_LABEL, repoName } from "./model";
import { finished, type TodoNode, uid } from "./tree";

const PRIO_DOT = { 1: "destructive", 2: "info", 3: "muted" } as const;
const MINUTE = 60_000;
const INDENT_PX = 18;

/** 每分钟走一次的现在, 倒计时用。 */
export function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), MINUTE);
    return () => clearInterval(id);
  }, []);
  return now;
}

export type LineOpts = { showGroup?: boolean; showRepo?: boolean; showArea?: boolean };

/** 一条待办与它显示出来的子孙; closed 里的节点收起。看板, 列表, 消息下挂的待办, 总览共用。 */
export function TodoTreeRows({ n, depth = 0, closed, toggle, open, opts, now }: { n: TodoNode; depth?: number; closed: Set<string>; toggle: (k: string) => void; open: (t: Todo) => void; opts: LineOpts; now: number }) {
  const shut = closed.has(uid(n.t));
  return (
    <>
      <TodoLine n={n} depth={depth} shut={shut} toggle={() => toggle(uid(n.t))} open={open} opts={opts} now={now} />
      {!shut && n.kids.map((k) => <TodoTreeRows key={uid(k.t)} n={k} depth={depth + 1} closed={closed} toggle={toggle} open={open} opts={opts} now={now} />)}
    </>
  );
}

export function TodoLine({ n, depth = 0, shut, toggle, open, opts, now }: { n: TodoNode; depth?: number; shut?: boolean; toggle?: () => void; open: (t: Todo) => void; opts: LineOpts; now: number }) {
  const t = n.t;
  const done = finished(t);
  const group = opts.showGroup ? chats.meta(t.channel) : undefined;
  const [left, hot] = t.due !== undefined ? countdown(t.due, now) : ["", false];
  const every = everyText(t.every);
  return (
    <div className="group flex items-start gap-1.5 rounded-lg px-1.5 py-1.5 transition-colors hover:bg-accent/60" style={{ paddingLeft: depth * INDENT_PX + 6 }}>
      {n.kids.length ? (
        <button type="button" aria-label={shut ? "展开子项" : "收起子项"} onClick={toggle} className="mt-0.5 rounded text-muted-foreground hover:text-foreground">
          <ChevronRight className={`size-4 transition-transform ${shut ? "" : "rotate-90"}`} />
        </button>
      ) : (
        <span className="w-4 shrink-0" />
      )}
      <Checkbox className="mt-0.5" checked={done} aria-label={done ? "标为未完成" : "完成"} onCheckedChange={(v) => void tick(t, v === true)} />
      <button type="button" onClick={() => open(t)} className="flex min-w-0 flex-1 flex-col gap-0.5 text-left">
        {n.above && (
          <span className="flex items-center gap-1 truncate text-xs text-muted-foreground">
            <CornerDownRight className="size-3 shrink-0" />
            {n.above.title}
          </span>
        )}
        <span className={`text-sm break-words ${done ? "text-muted-foreground line-through" : "text-foreground"}`}>
          {t.star && <Star className="mr-1 inline size-3.5 -translate-y-px fill-current text-warning" />}
          {t.title}
        </span>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground [&_svg]:size-3">
          {t.prio !== 2 && (
            <Badge variant="outline" dot={PRIO_DOT[t.prio]}>
              {PRIO_LABEL[t.prio]}
            </Badge>
          )}
          {t.due !== undefined && !done && <span className={hot ? "text-destructive" : ""}>{left}</span>}
          {every && (
            <span className="flex items-center gap-0.5">
              <Repeat />
              {every}
            </span>
          )}
          {t.remind !== undefined && !done && <Bell aria-label="有提醒" />}
          {opts.showRepo !== false && t.repo && (
            <span className="flex items-center gap-0.5">
              <GitBranch />
              {repoName(t.repo)}
              {t.issue ? `#${t.issue}` : ""}
              {t.gh?.state === "closed" ? " 已关" : ""}
            </span>
          )}
          {n.total > 0 && (
            <span>
              {n.done}/{n.total}
            </span>
          )}
          {opts.showArea && <span>{areaOf(t)}</span>}
          {group && <span className="truncate">{titleOf(group)}</span>}
        </span>
      </button>
    </div>
  );
}
