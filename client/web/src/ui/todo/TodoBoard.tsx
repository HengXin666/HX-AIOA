import { Button } from "@hx/ui/ui/button";
import { Checkbox } from "@hx/ui/ui/checkbox";
import { Label } from "@hx/ui/ui/label";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@hx/ui/ui/popover";
import { ListFilter, Plus, RefreshCw } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { TXT_LOADING } from "../../core/constants";
import { todos, type Todo } from "../../core/todos";
import { useTodoDetail, useTodos } from "./actions";
import { areaOf, areasOf, AXES, filtered, homeGroup, keep, NO_FILTER, NO_REPO, PRIO_LABEL, PRIOS, repoName, sections, type Axis, type Section, type TodoFilter } from "./model";
import { TodoTreeRows, useNow } from "./TodoLine";
import { uid } from "./tree";

export { useTodos } from "./actions";

const PREFS = "aioa.todo.board";
type Prefs = { axis: Axis; f: TodoFilter; all?: boolean };
const prefsKey = (channel?: string) => `${PREFS}.${channel ?? "*"}`;
function loadPrefs(channel?: string): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(prefsKey(channel)) ?? "{}") as Partial<Prefs>;
    return { axis: p.axis ?? "state", f: { ...NO_FILTER, ...p.f }, all: p.all };
  } catch {
    return { axis: "state", f: NO_FILTER };
  }
}
const toggleIn = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

/**
 * 待办看板 (对照安卓 todo/TodoBoard.kt, #152): 看板 (按状态分列) 与 分区 / 截止 / 日期 / 仓库 四种列表, 父子树可折叠,
 * 父项显示全部子孙进度, 默认藏已完成; channel 不传时看全部群, 群里可在 本群 / 全部 间切换。筛选按群记住。
 */
export function TodoBoard({ channel, onJump }: { channel?: string; onJump?: (channel: string, seq: number) => void }) {
  const all = useTodos();
  const now = useNow();
  const [p, setP] = useState(() => loadPrefs(channel));
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [open, add, detail] = useTodoDetail(onJump);
  useEffect(() => localStorage.setItem(prefsKey(channel), JSON.stringify(p)), [p, channel]);
  const scope = channel && !p.all ? channel : undefined;
  const mine = useMemo(() => all.filter((t) => !scope || t.channel === scope), [all, scope]);
  const rows = mine.filter(keep(p.f));
  const secs = sections(rows, p.axis, all, now);
  const kanban = p.axis === "state";
  const toggle = (k: string) => setClosed((s) => (s.has(k) ? new Set([...s].filter((x) => x !== k)) : new Set([...s, k])));
  const opts = { showGroup: !scope, showRepo: p.axis !== "repo", showArea: p.axis !== "area" && p.axis !== "due" };
  const setF = (f: Partial<TodoFilter>) => setP({ ...p, f: { ...p.f, ...f } });

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-1 px-3 py-2">
        {AXES.map((a) => (
          <Button key={a.id} size="xs" variant={p.axis === a.id ? "secondary" : "ghost"} onClick={() => setP({ ...p, axis: a.id })}>
            {a.label}
          </Button>
        ))}
        <span className="mx-1 h-4 w-px bg-border" />
        {channel && (
          <>
            <Button size="xs" variant={p.all ? "ghost" : "secondary"} onClick={() => setP({ ...p, all: false })}>
              本群
            </Button>
            <Button size="xs" variant={p.all ? "secondary" : "ghost"} onClick={() => setP({ ...p, all: true })}>
              全部
            </Button>
            <span className="mx-1 h-4 w-px bg-border" />
          </>
        )}
        <Filters f={p.f} rows={mine} set={setF} />
        <span className="ml-auto flex gap-1">
          <Button size="icon-xs" variant="ghost" aria-label="刷新" onClick={() => void todos.pull()}>
            <RefreshCw />
          </Button>
          <Button size="xs" onClick={() => add(scope ?? channel ?? homeGroup(all))}>
            <Plus />
            新建
          </Button>
        </span>
      </div>
      {todos.error && <p className="px-3 text-sm text-destructive">{todos.error}</p>}
      {!todos.loaded && <p className="px-3 text-sm text-muted-foreground">{TXT_LOADING}</p>}
      {todos.loaded && !rows.length && <p className="p-10 text-center text-sm text-muted-foreground">{mine.length ? "筛选后没有待办" : "还没有待办, 点新建, 或在群里丢个想法"}</p>}
      {rows.length > 0 && (
        <div className={`min-h-0 flex-1 overflow-auto px-3 pb-6 ${kanban ? "flex items-start gap-3" : "flex flex-col gap-3"}`}>
          {secs.map((s) => (
            <SectionView key={s.key} s={s} kanban={kanban} closed={closed} toggle={toggle} open={open} opts={opts} now={now} />
          ))}
        </div>
      )}
      {detail}
    </div>
  );
}

const COLUMN_TINT: Record<string, string> = { open: "bg-muted/40", doing: "bg-info/10", hold: "bg-warning/10", done: "bg-success/10" };

function SectionView({ s, kanban, closed, toggle, open, opts, now }: { s: Section; kanban: boolean; closed: Set<string>; toggle: (k: string) => void; open: (t: Todo) => void; opts: Parameters<typeof TodoTreeRows>[0]["opts"]; now: number }) {
  return (
    <section className={`flex flex-col gap-1 rounded-xl p-2 ${kanban ? `w-80 shrink-0 ${COLUMN_TINT[s.state ?? "open"]}` : "bg-muted/40"}`}>
      <h3 className="flex items-baseline gap-2 px-1 pb-1 text-sm font-semibold text-foreground">
        {s.title}
        <span className="text-xs font-normal text-muted-foreground">{s.sub}</span>
      </h3>
      {s.groups.map((g) => (
        <div key={g.key} className="flex flex-col">
          {g.title && <h4 className="px-1.5 pt-1 text-xs font-medium text-muted-foreground">{g.title}</h4>}
          {g.nodes.map((n) => (
            <TodoTreeRows key={uid(n.t)} n={n} closed={closed} toggle={toggle} open={open} opts={opts} now={now} />
          ))}
        </div>
      ))}
      {kanban && !s.groups.some((g) => g.nodes.length) && <p className="px-1.5 py-3 text-xs text-muted-foreground">没有</p>}
    </section>
  );
}

/** 筛选: 仓库多选, 分区多选, 优先级, 只看重点, 只看有 issue, 显示已完成。改了立即生效并记住。 */
function Filters({ f, rows, set }: { f: TodoFilter; rows: Todo[]; set: (f: Partial<TodoFilter>) => void }) {
  const repos = [...new Set(rows.map((t) => t.repo ?? NO_REPO))].sort();
  const areas = [...new Set([...areasOf(rows), ...rows.map(areaOf)])];
  const on = filtered(f);
  const Check = ({ checked, onChange, children }: { checked: boolean; onChange: () => void; children: React.ReactNode }) => (
    <Label className="flex items-center gap-2 text-sm font-normal text-foreground">
      <Checkbox checked={checked} onCheckedChange={onChange} />
      {children}
    </Label>
  );
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="xs" variant={on ? "secondary" : "ghost"}>
          <ListFilter />
          筛选{on ? " ·" : ""}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="flex w-72 flex-col gap-3">
        <PopoverTitle>筛选</PopoverTitle>
        <div className="flex flex-col gap-1.5">
          <Check checked={f.done} onChange={() => set({ done: !f.done })}>
            显示已完成
          </Check>
          <Check checked={f.star} onChange={() => set({ star: !f.star })}>
            只看重点
          </Check>
          <Check checked={f.issue} onChange={() => set({ issue: !f.issue })}>
            只看关联了 issue 的
          </Check>
        </div>
        <div className="flex flex-wrap gap-1">
          {PRIOS.map((x) => (
            <Button key={x} size="xs" variant={f.prios.includes(x) ? "secondary" : "ghost"} onClick={() => set({ prios: toggleIn(f.prios, x) })}>
              {PRIO_LABEL[x]}
            </Button>
          ))}
        </div>
        <div className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">分区 (不选为全部)</span>
          <div className="flex flex-wrap gap-1">
            {areas.map((a) => (
              <Button key={a} size="xs" variant={f.areas.includes(a) ? "secondary" : "ghost"} onClick={() => set({ areas: toggleIn(f.areas, a) })}>
                {a}
              </Button>
            ))}
          </div>
        </div>
        {repos.length > 1 && (
          <div className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">仓库 (不选为全部)</span>
            <div className="flex max-h-40 flex-col gap-1.5 overflow-y-auto">
              {repos.map((r) => (
                <Check key={r} checked={f.repos.includes(r)} onChange={() => set({ repos: toggleIn(f.repos, r) })}>
                  {r === NO_REPO ? r : repoName(r)}
                </Check>
              ))}
            </div>
          </div>
        )}
        {on && (
          <Button size="xs" variant="ghost" className="self-start" onClick={() => set({ ...NO_FILTER, done: f.done })}>
            清除筛选
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}
