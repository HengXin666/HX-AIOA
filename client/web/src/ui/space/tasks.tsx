import {
  PATH_TASKS,
  type Item,
  type TaskLogEntry,
  type TaskSnapshot,
} from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Input } from "@hx/ui/ui/input";
import { SendHorizontal } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useFeed } from "../../app/hooks";
import { api } from "../../core/auth";
import { feed } from "../../core/feed";
import { expiredOf, TaskCard } from "../agent/TaskCard";
import { useAnswer } from "../agent/useAnswer";

// 工作台的交互组件 (#167): 任务卡 / 确认 / 对话, 与安卓 SpaceItems.kt 的 Tasks 与 ChatView 一致, 直接在空间里操作
const ANY = "*";
const DEFAULT_LIMIT = 3;
const CHAT_LINES = 8;
const ACT_ASK = "ask";
const MUTED = "py-3 text-xs text-muted-foreground";

type Line = { role: TaskLogEntry["role"]; text: string };
const subjectsOf = (it: Item) =>
  it.bind?.length ? it.bind.map((b) => b.subject) : [ANY];
const limitOf = (it: Item, d: number) =>
  typeof it.props?.limit === "number" ? it.props.limit : d;

/** task_card 按任务 id 选, approval 按 Agent 选且只留等待确认的 */
export function TaskItems({
  item,
  waitingOnly,
}: {
  item: Item;
  waitingOnly: boolean;
}) {
  const snap = useFeed();
  const [answer, dialog] = useAnswer();
  const subjects = subjectsOf(item);
  const tasks = Object.values(snap.tasks)
    .filter((t) => {
      const key = waitingOnly ? t.agent : t.id;
      return (
        (subjects.includes(ANY) || subjects.includes(key)) &&
        (!waitingOnly || (t.state === "waiting" && !expiredOf(t)))
      );
    })
    .sort((a, b) => b.updated - a.updated)
    .slice(0, limitOf(item, DEFAULT_LIMIT));
  if (!tasks.length)
    return (
      <p className={MUTED}>
        {!snap.loaded
          ? "等待连接"
          : waitingOnly
            ? "没有待我处理的确认"
            : "暂无任务"}
      </p>
    );
  return (
    <div className="flex flex-col gap-2">
      {tasks.map((t) => (
        <TaskCard
          key={t.id}
          task={t}
          pending={snap.pending[t.id]}
          onOption={(o) => answer(t, o)}
        />
      ))}
      {dialog}
    </div>
  );
}

const STATE_TEXT: Record<string, string> = {
  running: "运行中",
  waiting: "等待确认",
  done: "完成",
  failed: "失败",
  cancelled: "已取消",
};

/** 对话: 取最近一个匹配的任务, 首次显示拉完整记录, 之后本地追加自己发的; 发送走 act ask */
export function ChatItem({ item }: { item: Item }) {
  const snap = useFeed();
  const ids = subjectsOf(item);
  const agent =
    typeof item.props?.agent === "string" ? item.props.agent : undefined;
  const task: TaskSnapshot | undefined = Object.values(snap.tasks)
    .filter(
      (t) =>
        (ids.includes(ANY) || ids.includes(t.id)) &&
        (!agent || t.agent === agent),
    )
    .sort((a, b) => b.updated - a.updated)[0];
  const [lines, setLines] = useState<Line[]>([]);
  const [draft, setDraft] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const tid = task?.id;
  const updated = task?.updated;
  useEffect(() => {
    if (!tid) return;
    let alive = true;
    void api<{ log?: TaskLogEntry[] }>(
      `${PATH_TASKS}/${encodeURIComponent(tid)}`,
    ).then(
      (r) =>
        alive &&
        setLines(
          (r?.log ?? []).map((l) => ({ role: l.role, text: l.text || l.kind })),
        ),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [tid, updated]);
  useEffect(
    () => end.current?.scrollIntoView({ block: "nearest" }),
    [lines.length],
  );
  if (!task)
    return <p className={MUTED}>{snap.loaded ? "还没有对话" : "等待连接"}</p>;
  const send = () => {
    const text = draft.trim();
    if (!text || !feed.act(task.id, ACT_ASK, undefined, false, text)) return;
    setLines((l) => [...l, { role: "user", text }]);
    setDraft("");
  };
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-sm font-medium">
          {task.title}
        </span>
        <span className="text-xs text-muted-foreground">
          {STATE_TEXT[task.state] ?? task.state}
        </span>
      </div>
      <div className="flex max-h-64 flex-col gap-1.5 overflow-y-auto">
        {lines.slice(-limitOf(item, CHAT_LINES)).map((l, i) => (
          <Bubble key={i} line={l} />
        ))}
        <div ref={end} />
      </div>
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={`对 ${task.agent} 说点什么`}
          className="h-8"
        />
        <Button
          type="submit"
          size="icon-sm"
          disabled={!draft.trim()}
          aria-label="发送"
        >
          <SendHorizontal />
        </Button>
      </form>
    </div>
  );
}

function Bubble({ line }: { line: Line }) {
  if (line.role === "system")
    return (
      <p className="text-center text-[11px] text-muted-foreground">
        {line.text}
      </p>
    );
  const mine = line.role === "user";
  return (
    <div className={`flex ${mine ? "justify-end" : "justify-start"}`}>
      <p
        className={`max-w-[85%] rounded-lg px-2.5 py-1.5 text-[13px] whitespace-pre-wrap ${mine ? "bg-primary text-primary-foreground" : "bg-muted text-foreground"}`}
      >
        {line.text}
      </p>
    </div>
  );
}
