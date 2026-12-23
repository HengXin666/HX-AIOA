import { Button } from "@hx/ui/ui/button";
import { Checkbox } from "@hx/ui/ui/checkbox";
import { Label } from "@hx/ui/ui/label";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@hx/ui/ui/popover";
import { TODO_PLUGIN, TODO_SHARE_AREA, todoAreaOf, type ShareView } from "@hx-aioa/protocol";
import { VirtualList } from "@hx/ui/ui/virtual-list";
import { ListFilter, ListTodo, Plus, RefreshCw, Share2 } from "lucide-react";
import { useEffect, useMemo, useState, useSyncExternalStore, type RefObject } from "react";
import { shares, useShares } from "../../core/shares";
import { DEFAULT_TODO_GROUP, sharedTodos, todos, type Todo } from "../../core/todos";
import { useTodoDetail, useTodos } from "./actions";
import { areaOf, areasOf, AXES, DEFAULT_AXIS, filtered, flowOf, homeGroup, keep, NO_FILTER, NO_REPO, PRIO_LABEL, PRIOS, repoName, sections, type Axis, type Section, type TodoFilter } from "./model";
import { TodoNext } from "./TodoNext";
import { TodoLine, useNow, type LineOpts } from "./TodoLine";
import { uid, type TodoNode } from "./tree";
import { KitLoading, KitChips, KitQuiet, KitSegment } from "../kit";

export { useTodos } from "./actions";

// 筛选与范围按群记在本机; 看法 (视图) 记在查询串 ?tv=, 不写是默认的 接下来 (#1100), 刷新与发链接都能还原, 换看法不进历史
const PREFS = "aioa.todo.board";
type Prefs = { f: TodoFilter; all?: boolean };
const prefsKey = (channel?: string) => `${PREFS}.${channel ?? "*"}`;
function loadPrefs(channel?: string): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(prefsKey(channel)) ?? "{}") as Partial<Prefs>;
    return { f: { ...NO_FILTER, ...p.f }, all: p.all };
  } catch {
    return { f: NO_FILTER };
  }
}
const VIEW_PARAM = "tv";
const VIEW_EVENT = "aioa:todo-view";
const readAxis = (): Axis => {
  const v = new URLSearchParams(location.search).get(VIEW_PARAM);
  return AXES.some((a) => a.id === v) ? (v as Axis) : DEFAULT_AXIS;
};
const onUrl = (fn: () => void) => {
  window.addEventListener("popstate", fn);
  window.addEventListener(VIEW_EVENT, fn);
  return () => {
    window.removeEventListener("popstate", fn);
    window.removeEventListener(VIEW_EVENT, fn);
  };
};
function setAxis(axis: Axis): void {
  const url = new URL(location.href);
  if (axis === DEFAULT_AXIS) url.searchParams.delete(VIEW_PARAM);
  else url.searchParams.set(VIEW_PARAM, axis);
  history.replaceState(history.state, "", url);
  window.dispatchEvent(new Event(VIEW_EVENT));
}
// 虚拟列表的行高估计与预渲染行数
const ROW_PX = 52;
const HEAD_PX = 32;
const OVERSCAN = 8;
// 来源里 "我的" 的取值 (src 为空串)
const MINE = "mine";
const toggleIn = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

/**
 * 待办看板 (对照安卓 todo/TodoBoard.kt, #152): 看板 (按状态分列) 与 分区 / 截止 / 日期 / 仓库 四种列表, 父子树可折叠,
 * 父项显示全部子孙进度, 默认藏已完成; channel 不传时看全部群, 群里可在 本群 / 全部 间切换。筛选按群记住。
 */
export function TodoBoard({ channel, onJump }: { channel?: string; onJump?: (channel: string, seq: number) => void }) {
  // 看哪份: 空是自己的, 否则是共享给我的那个所有者 (#204); 只在整页看板 (不在群里) 切
  const [src, setSrc] = useState("");
  const lists = useShares();
  const withMe = channel ? [] : lists.in.filter((s) => s.state === "active" && s.plugin === TODO_PLUGIN && s.type === TODO_SHARE_AREA);
  const owners = [...new Map(withMe.map((s) => [s.owner, s])).values()];
  const from = src && owners.some((s) => s.owner === src) ? src : "";
  const mineAreas = withMe.filter((s) => s.owner === from);
  const store = from ? sharedTodos(from) : todos;
  store.ro = mineAreas.length > 0 && mineAreas.every((s) => s.role === "read");
  const all = useTodos(store);
  const now = useNow();
  const [p, setP] = useState(() => loadPrefs(channel));
  const axis = useSyncExternalStore(onUrl, readAxis);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [open, add, detail] = useTodoDetail(onJump, store);
  const out = new Map<string, number>();
  if (!from) for (const s of lists.out) if (s.plugin === TODO_PLUGIN && s.type === TODO_SHARE_AREA) out.set(s.rid, (out.get(s.rid) ?? 0) + 1);
  useEffect(() => localStorage.setItem(prefsKey(channel), JSON.stringify(p)), [p, channel]);
  const scope = channel && !p.all ? channel : undefined;
  const mine = useMemo(() => all.filter((t) => !scope || t.channel === scope), [all, scope]);
  // 按派活方看时已完成总在板上, 等主人勾选清除 (#1062); 接下来把已完成折在最后
  const board = axis === "lead";
  const next = axis === "next";
  const rows = mine.filter(keep(board || next ? { ...p.f, done: true } : p.f));
  const flow = useMemo(() => ({ flow: flowOf(all), byUid: new Map(all.map((t) => [uid(t), t])) }), [all]);
  const secs = next ? [] : sections(rows, axis, all, now).map((s) => (axis === "area" && out.get(s.key) ? { ...s, sub: `${s.sub} · 已共享给 ${out.get(s.key)} 人` } : s));
  // 在共享来的分区里新建: 默认放进第一个可编辑的分区, 群用该分区已有待办的群 (服务端只认这些)
  const newIn = (): [string, string?] => {
    if (!from) return [scope ?? channel ?? homeGroup(all)];
    const area = mineAreas.find((s) => s.role === "write")?.rid ?? mineAreas[0]?.rid;
    return [all.find((t) => todoAreaOf(t) === area)?.channel ?? DEFAULT_TODO_GROUP, area];
  };
  const kanban = axis === "state" || board;
  const toggle = (k: string) => setClosed((s) => (s.has(k) ? new Set([...s].filter((x) => x !== k)) : new Set([...s, k])));
  const opts: LineOpts = { showGroup: !scope && !board, showRepo: axis !== "repo", showArea: axis !== "area" && axis !== "due" && !board && !next, board, ...flow };
  const setF = (f: Partial<TodoFilter>) => setP({ ...p, f: { ...p.f, ...f } });

  return (
    <div className="flex h-full min-h-0 flex-col">
      {owners.length > 0 && <Sources owners={owners} src={from} set={setSrc} areas={withMe} />}
      <div className="flex flex-wrap items-center gap-1 px-3 py-2">
        <KitSegment label="看法" value={axis} onChange={setAxis} options={AXES.map((a) => ({ value: a.id, label: a.label }))} />
        <span className="mx-1 h-4 w-px bg-border" />
        {channel && (
          <>
            <KitSegment label="范围" value={p.all ? "all" : "chat"} onChange={(v) => setP({ ...p, all: v === "all" })} options={[{ value: "chat", label: "本群" }, { value: "all", label: "全部" }]} />
            <span className="mx-1 h-4 w-px bg-border" />
          </>
        )}
        <Filters f={p.f} rows={mine} set={setF} />
        <span className="ml-auto flex gap-1">
          <Button size="icon-xs" variant="ghost" aria-label="刷新" onClick={() => void store.pull()}>
            <RefreshCw />
          </Button>
          {!from && !channel && (
            <Button size="xs" variant="ghost" onClick={() => shares.open({ plugin: TODO_PLUGIN, type: TODO_SHARE_AREA, ...(p.f.areas.length === 1 ? { rid: p.f.areas[0] } : {}) })}>
              <Share2 />
              共享
            </Button>
          )}
          {!store.ro && (
            <Button size="xs" onClick={() => add(newIn()[0], undefined, newIn()[1])}>
              <Plus />
              新建
            </Button>
          )}
        </span>
      </div>
      {store.error && <p className="px-3 text-sm text-destructive">{store.error}</p>}
      {!store.loaded && <KitLoading rows={6} />}
      {store.loaded && !rows.length && (
        <KitQuiet icon={<ListTodo />} action={mine.length && filtered(p.f) ? <Button size="xs" variant="ghost" onClick={() => setF({ ...NO_FILTER, done: p.f.done })}>清除筛选</Button> : undefined}>
          {mine.length ? "筛选后没有待办。" : "还没有待办。点新建, 或在群里丢个想法。"}
        </KitQuiet>
      )}
      {rows.length > 0 && next && <TodoNext rows={rows} all={all} open={open} opts={opts} now={now} />}
      {rows.length > 0 && kanban && (
        <div className="flex min-h-0 flex-1 items-stretch gap-3 overflow-x-auto px-3 pb-6">
          {secs.map((s) => (
            <Column key={s.key} s={s} closed={closed} toggle={toggle} open={open} opts={opts} now={now} />
          ))}
        </div>
      )}
      {rows.length > 0 && !next && !kanban && <ListView secs={secs} closed={closed} toggle={toggle} open={open} opts={opts} now={now} />}
      {detail}
    </div>
  );
}

/** 看哪份: 我的, 或别人共享给我的 (每个所有者一项, 标出分区与角色)。 */
function Sources({ owners, src, set, areas }: { owners: ShareView[]; src: string; set: (v: string) => void; areas: ShareView[] }) {
  return (
    <div className="flex flex-wrap items-center gap-1 border-b border-border px-3 py-1.5">
      <KitSegment label="来源" value={src || MINE} onChange={(v) => set(v === MINE ? "" : v)} className="flex-wrap" options={[{ value: MINE, label: "我的" }, ...owners.map((o) => ({ value: o.owner, icon: <Share2 />, label: `共享自 ${o.ownerName}: ${areas.filter((a) => a.owner === o.owner).map((a) => `${a.title}${a.role === "read" ? " (只读)" : ""}`).join(", ")}` }))]} />
    </div>
  );
}

const COLUMN_TINT: Record<string, string> = { open: "bg-muted/40", doing: "bg-info/10", hold: "bg-warning/10", done: "bg-success/10" };

// 虚拟列表的一项: 分节头, 分组头, 或一行待办 (父子树按收起状态摊平)
type Entry = { key: string; kind: "section"; s: Section } | { key: string; kind: "group"; title: string } | { key: string; kind: "row"; n: TodoNode; depth: number };
function flat(nodes: TodoNode[], closed: Set<string>, depth = 0, out: Entry[] = []): Entry[] {
  for (const n of nodes) {
    out.push({ key: uid(n.t), kind: "row", n, depth });
    if (!closed.has(uid(n.t))) flat(n.kids, closed, depth + 1, out);
  }
  return out;
}
function entriesOf(s: Section, closed: Set<string>, head: boolean): Entry[] {
  return [...(head ? [{ key: `s:${s.key}`, kind: "section" as const, s }] : []), ...s.groups.flatMap((g) => [...(g.title ? [{ key: `g:${g.key}`, kind: "group" as const, title: g.title }] : []), ...flat(g.nodes, closed)])];
}
type ViewProps = { closed: Set<string>; toggle: (k: string) => void; open: (t: Todo) => void; opts: LineOpts; now: number };

function EntryView({ e, closed, toggle, open, opts, now }: ViewProps & { e: Entry }) {
  if (e.kind === "section")
    return (
      <h3 className="flex items-baseline gap-2 px-1 pt-3 pb-1 text-sm font-semibold text-foreground">
        {e.s.title}
        <span className="text-xs font-normal text-muted-foreground">{e.s.sub}</span>
      </h3>
    );
  if (e.kind === "group") return <h4 className="px-1.5 pt-1 text-xs font-medium text-muted-foreground">{e.title}</h4>;
  const k = uid(e.n.t);
  return <TodoLine n={e.n} depth={e.depth} shut={closed.has(k)} toggle={() => toggle(k)} open={open} opts={opts} now={now} />;
}

function Entries({ items, scroller, ...p }: ViewProps & { items: Entry[]; scroller?: RefObject<HTMLDivElement | null> }) {
  return (
    <VirtualList
      className={scroller ? undefined : "min-h-0 flex-1"}
      items={items}
      getKey={(e) => e.key}
      estimateSize={(e) => (e.kind === "row" ? ROW_PX : HEAD_PX)}
      overscan={OVERSCAN}
      scrollParent={scroller ?? "self"}
      renderItem={(e) => <EntryView e={e} {...p} />}
    />
  );
}

/** 看板的一列: 列头 + 本列自己滚动的虚拟列表。 */
function Column({ s, ...p }: ViewProps & { s: Section }) {
  const items = entriesOf(s, p.closed, false);
  return (
    <section className={`flex w-80 shrink-0 flex-col gap-1 rounded-xl p-2 ${COLUMN_TINT[s.state ?? "open"]}`}>
      <h3 className="flex items-baseline gap-2 px-1 pb-1 text-sm font-semibold text-foreground">
        {s.title}
        <span className="text-xs font-normal text-muted-foreground">{s.sub}</span>
      </h3>
      {items.length ? <Entries items={items} {...p} /> : <p className="px-1.5 py-3 text-xs text-muted-foreground">没有</p>}
    </section>
  );
}

/** 分区 / 截止 / 日期 / 仓库: 整页一个滚动区, 分节头与行摊成一份虚拟列表。 */
function ListView({ secs, ...p }: ViewProps & { secs: Section[] }) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const scroller = useMemo(() => ({ current: el }), [el]);
  const items = secs.flatMap((s) => entriesOf(s, p.closed, true));
  return (
    <div ref={setEl} className="min-h-0 flex-1 overflow-y-auto px-3 pb-6">
      <div className="mx-auto max-w-3xl">
        {el && <Entries items={items} scroller={scroller} {...p} />}
      </div>
    </div>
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
        <KitChips label="优先级" multiple value={f.prios.map(String)} onChange={(v) => set({ prios: v.map(Number) })} options={PRIOS.map((x) => ({ value: String(x), label: PRIO_LABEL[x] }))} />
        <div className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">分区 (不选为全部)</span>
          <KitChips label="分区" multiple value={f.areas} onChange={(areas) => set({ areas })} options={areas.map((a) => ({ value: a, label: a }))} />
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
