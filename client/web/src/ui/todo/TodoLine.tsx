import { Badge } from "@hx/ui/ui/badge";
import { Checkbox } from "@hx/ui/ui/checkbox";
import { Bell, ChevronRight, CornerDownRight, ExternalLink, GitBranch, Repeat, Star, UserRound } from "lucide-react";
import { useEffect, useState } from "react";
import { chats, titleOf } from "../../core/chats";
import type { Todo } from "../../core/todos";
import { clearDone, tick } from "./actions";
import { areaOf, countdown, everyText, PRIO_LABEL, repoName } from "./model";
import { finished, type TodoNode, uid } from "./tree";

const PRIO_DOT = { 1: "destructive", 2: "info", 3: "muted" } as const;
const MINUTE = 60_000;
const INDENT_PX = 18;
// 勾选清除后先划掉, 停一会再删, 主人看得到划掉的那一下
const CLEAR_DELAY_MS = 1200;

/** 每分钟走一次的现在, 倒计时用。 */
export function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), MINUTE);
    return () => clearInterval(id);
  }, []);
  return now;
}

// board: 按派活方看 (#1062), 已完成的勾选是清除
export type LineOpts = { showGroup?: boolean; showRepo?: boolean; showArea?: boolean; board?: boolean };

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

// https://github.com/o/r/issues/12 -> r#12, 其余给域名
function linkText(link: string): string {
  const m = /github\.com\/[^/]+\/([^/]+)\/(?:issues|pull)\/(\d+)/.exec(link);
  if (m) return `${m[1]}#${m[2]}`;
  try {
    return new URL(link).host;
  } catch {
    return link;
  }
}

export function TodoLine({ n, depth = 0, shut, toggle, open, opts, now }: { n: TodoNode; depth?: number; shut?: boolean; toggle?: () => void; open: (t: Todo) => void; opts: LineOpts; now: number }) {
  const t = n.t;
  const done = finished(t);
  const group = opts.showGroup ? chats.meta(t.channel) : undefined;
  const [left, hot] = t.due !== undefined ? countdown(t.due, now) : ["", false];
  const every = everyText(t.every);
  const [clearing, setClearing] = useState(false);
  const clears = Boolean(opts.board && done);
  const struck = clears ? clearing : done;
  const check = (v: boolean) => {
    if (!clears) return void tick(t, v);
    if (!v || clearing) return;
    setClearing(true);
    setTimeout(() => void clearDone(t), CLEAR_DELAY_MS);
  };
  return (
    <div className="group flex items-start gap-1.5 rounded-lg px-1.5 py-1.5 transition-colors hover:bg-accent/60" style={{ paddingLeft: depth * INDENT_PX + 6 }}>
      {n.kids.length ? (
        <button type="button" aria-label={shut ? "展开子项" : "收起子项"} onClick={toggle} className="mt-0.5 rounded text-muted-foreground hover:text-foreground">
          <ChevronRight className={`size-4 transition-transform ${shut ? "" : "rotate-90"}`} />
        </button>
      ) : (
        <span className="w-4 shrink-0" />
      )}
      <Checkbox className="mt-0.5" checked={clears ? clearing : done} aria-label={clears ? "勾选清除" : done ? "标为未完成" : "完成"} onCheckedChange={(v) => check(v === true)} />
      <button type="button" onClick={() => open(t)} className="flex min-w-0 flex-1 flex-col gap-0.5 text-left">
        {n.above && (
          <span className="flex items-center gap-1 truncate text-xs text-muted-foreground">
            <CornerDownRight className="size-3 shrink-0" />
            {n.above.title}
          </span>
        )}
        <span className={`text-sm break-words ${struck ? "text-muted-foreground line-through" : "text-foreground"}`}>
          {t.star && <Star className="mr-1 inline size-3.5 -translate-y-px fill-current text-warning" />}
          {t.title}
        </span>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground [&_svg]:size-3">
          {t.prio !== 2 && (
            <Badge variant="outline" dot={PRIO_DOT[t.prio]}>
              {PRIO_LABEL[t.prio]}
            </Badge>
          )}
          {opts.board && t.state === "doing" && <Badge variant="outline" dot="info">进行中</Badge>}
          {opts.board && t.who && (
            <span className="flex items-center gap-0.5">
              <UserRound />
              {t.who}
            </span>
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
      {opts.board && t.link && (
        <a href={t.link} target="_blank" rel="noreferrer" className="mt-0.5 flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground hover:text-foreground [&_svg]:size-3">
          <ExternalLink />
          {linkText(t.link)}
        </a>
      )}
    </div>
  );
}
