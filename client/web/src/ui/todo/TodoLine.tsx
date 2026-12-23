import { Button } from "@hx/ui/ui/button";
import { Checkbox } from "@hx/ui/ui/checkbox";
import type { TodoFlow } from "@hx-aioa/protocol";
import { Bell, Briefcase, ChevronRight, Clock, CornerDownRight, ExternalLink, GitBranch, Hourglass, Repeat, Unlock, UserRound } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { chats, titleOf } from "../../core/chats";
import type { Todo } from "../../core/todos";
import { KIT_TEXT, KitRow, type KitBadge } from "../kit";
import { clearDone, tick } from "./actions";
import { areaOf, countdown, everyText, PRIO_LABEL, repoName } from "./model";
import { finished, type TodoNode, uid } from "./tree";

const MINUTE = 60_000;
const INDENT_PX = 18;
// 勾选清除后先划掉, 停一会再删, 主人看得到划掉的那一下
const CLEAR_DELAY_MS = 1200;
// 一行至多两个标签 (list-row 模式)
const MAX_BADGES = 2;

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
// flow / byUid 给了就标出 等谁 与 解锁几条 (#1100)
export type LineOpts = { showGroup?: boolean; showRepo?: boolean; showArea?: boolean; board?: boolean; flow?: Map<string, TodoFlow>; byUid?: Map<string, Todo> };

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

function Fact({ icon, tone, children }: { icon?: ReactNode; tone?: "danger"; children: ReactNode }) {
  return (
    <span className={`mr-2.5 inline-flex items-center gap-0.5 whitespace-nowrap align-middle [&_svg]:size-3 ${tone ? KIT_TEXT[tone] : ""}`}>
      {icon}
      {children}
    </span>
  );
}

/** 等谁: 第一个前置的标题, 多的写 +N。 */
export function waitingText(f: TodoFlow | undefined, byUid?: Map<string, Todo>): string | null {
  if (!f?.waiting.length) return null;
  const first = byUid?.get(f.waiting[0]!)?.title ?? "前置";
  return f.waiting.length > 1 ? `等 ${first} +${f.waiting.length - 1}` : `等 ${first}`;
}

/** 一条待办 (#1100 用 KitRow 重做): 行首勾选, 标题, 次行一排小事实 (上级, 等谁, 解锁, 截止, 派活方 / 在做的人, issue), 至多两个标签, 点开是详情。 */
export function TodoLine({ n, depth = 0, shut, toggle, open, opts, now }: { n: TodoNode; depth?: number; shut?: boolean; toggle?: () => void; open: (t: Todo) => void; opts: LineOpts; now: number }) {
  const t = n.t;
  const done = finished(t);
  const group = opts.showGroup ? chats.meta(t.channel) : undefined;
  const [left, hot] = t.due !== undefined ? countdown(t.due, now) : ["", false];
  const every = everyText(t.every);
  const flow = opts.flow?.get(uid(t));
  const waiting = waitingText(flow, opts.byUid);
  const unlocks = flow?.unlocks.length ?? 0;
  const [clearing, setClearing] = useState(false);
  const clears = Boolean(opts.board && done);
  const struck = clears ? clearing : done;
  const check = (v: boolean) => {
    if (!clears) return void tick(t, v);
    if (!v || clearing) return;
    setClearing(true);
    setTimeout(() => void clearDone(t), CLEAR_DELAY_MS);
  };
  const badges: KitBadge[] = [
    ...(t.state === "doing" && !done ? [{ text: "进行中", tone: "primary" as const, live: true }] : []),
    ...(t.star && !done ? [{ text: "重点", tone: "warning" as const }] : []),
    ...(t.prio !== 2 && !done ? [{ text: PRIO_LABEL[t.prio], tone: t.prio === 1 ? ("danger" as const) : ("muted" as const) }] : []),
  ].slice(0, MAX_BADGES);
  // 派活方 (看板里按它分了节就不再写) 与在做的人
  const lead = opts.board ? undefined : t.lead;
  const facts: [string, ReactNode][] = [];
  const fact = (key: string, node: ReactNode, on: unknown) => void (on && facts.push([key, node]));
  fact("above", <Fact icon={<CornerDownRight />}>{n.above?.title}</Fact>, n.above);
  fact("wait", <Fact icon={<Hourglass />}>{waiting}</Fact>, waiting);
  fact("unlock", <Fact icon={<Unlock />}>解锁 {unlocks} 条</Fact>, unlocks > 0 && !done);
  fact("due", <Fact icon={<Clock />} tone={hot ? "danger" : undefined}>{left}</Fact>, t.due !== undefined && !done);
  fact("every", <Fact icon={<Repeat />}>{every}</Fact>, every);
  fact("remind", <Fact icon={<Bell aria-label="有提醒" />}>{null}</Fact>, t.remind !== undefined && !done);
  fact("lead", <Fact icon={<Briefcase />}>{lead}</Fact>, lead);
  fact("who", <Fact icon={<UserRound />}>{t.who}</Fact>, t.who);
  fact("repo", <Fact icon={<GitBranch />}>{t.repo ? `${repoName(t.repo)}${t.issue ? `#${t.issue}` : ""}${t.gh?.state === "closed" ? " 已关" : ""}` : null}</Fact>, opts.showRepo !== false && t.repo);
  fact("link", <Fact icon={<GitBranch />}>{t.link ? linkText(t.link) : null}</Fact>, opts.board && t.link && !t.repo);
  fact("kids", <Fact>{n.done}/{n.total}</Fact>, n.total > 0);
  fact("area", <Fact>{areaOf(t)}</Fact>, opts.showArea);
  fact("group", <Fact>{group ? titleOf(group) : null}</Fact>, group);
  const actions = (n.kids.length > 0 || (opts.board && t.link)) && (
    <>
      {opts.board && t.link && (
        <Button asChild size="icon-xs" variant="ghost" aria-label={`打开 ${linkText(t.link)}`}>
          <a href={t.link} target="_blank" rel="noreferrer">
            <ExternalLink />
          </a>
        </Button>
      )}
      {n.kids.length > 0 && (
        <Button size="icon-xs" variant="ghost" aria-label={shut ? "展开子项" : "收起子项"} onClick={toggle}>
          <ChevronRight className={`transition-transform ${shut ? "" : "rotate-90"}`} />
        </Button>
      )}
    </>
  );
  return (
    <div style={depth ? { paddingLeft: depth * INDENT_PX } : undefined} data-todo-row={t.id}>
      <KitRow
        size="sm"
        title={t.title}
        sub={facts.length ? facts.map(([k, node]) => <span key={k}>{node}</span>) : undefined}
        lines={1}
        dim={struck}
        badges={badges}
        onOpen={() => open(t)}
        media={
          <span className="relative z-10 flex">
            <Checkbox checked={clears ? clearing : done} aria-label={clears ? "勾选清除" : done ? "标为未完成" : "完成"} onCheckedChange={(v) => check(v === true)} />
          </span>
        }
        actions={actions || undefined}
      />
    </div>
  );
}
