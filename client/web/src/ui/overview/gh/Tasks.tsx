import { GTasks } from "../glyphs";
import { Activity, CircleCheck, CircleX, Loader } from "lucide-react";
import { useFeed } from "../../../app/hooks";
import { link } from "../../../app/router";
import { HARNESS } from "../../../core/constants";
import { shortTime } from "../../ChatList";
import { TaskCard } from "../../agent/TaskCard";
import { useAnswer } from "../../agent/useAnswer";
import { KitBlock, KitQuiet, TONE } from "../../kit";

const SHOWN = 6;
const STATE = {
  failed: { icon: CircleX, color: TONE.danger, text: "失败" },
  done: { icon: CircleCheck, color: TONE.success, text: "完成" },
} as const;

// agent harness 任务 (对照安卓 DevBoard 的待确认任务卡 + "进行中与最近结束")
export function Tasks({ className }: { className?: string }) {
  const snap = useFeed();
  const [answer, dialog] = useAnswer();
  const tasks = Object.values(snap.tasks);
  const waiting = tasks
    .filter((t) => t.state === "waiting")
    .sort((a, b) => b.updated - a.updated);
  const recent = tasks
    .filter((t) => t.state !== "waiting")
    .sort((a, b) => b.updated - a.updated)
    .slice(0, SHOWN);
  return (
    <KitBlock
      title={`${HARNESS} 任务`}
      icon={<GTasks />}
      count={tasks.length}
      hint="进行中与最近结束"
      className={className}
    >
      {dialog}
      {waiting.map((t) => (
        <TaskCard
          key={t.id}
          task={t}
          pending={snap.pending[t.id]}
          onOption={(o) => answer(t, o)}
        />
      ))}
      {!recent.length && !waiting.length && (
        <KitQuiet icon={<Activity />}>还没有任务</KitQuiet>
      )}
      <div className="-mx-2 flex flex-col">
        {recent.map((t) => {
          const s = STATE[t.state as keyof typeof STATE] ?? {
            icon: Loader,
            color: TONE.primary,
            text: "进行中",
          };
          return (
            <a
              key={t.id}
              href={link("agent")}
              className="flex items-center gap-2.5 rounded-md px-2 py-1.5 hover:bg-muted/60"
            >
              <s.icon className="size-4 shrink-0" style={{ color: s.color }} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">{t.title}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {[t.agent, t.step ?? t.summary].filter(Boolean).join(", ")}
                </span>
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {shortTime(t.updated)}
              </span>
            </a>
          );
        })}
      </div>
    </KitBlock>
  );
}
