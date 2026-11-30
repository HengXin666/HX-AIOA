import type { AccessStep } from "@hx-aioa/protocol";
import { AlertTriangle, Check } from "lucide-react";
import { ago } from "../agent-status";

// 接入步骤条 (#201): HX-UI 还没有 Steps 组件 (HengXin666/HX-UI#87), 先用主题 token 拼一个, 组件发布后换掉
const DOT: Record<AccessStep["state"], string> = {
  done: "border-success bg-success text-success-foreground",
  current: "border-primary bg-primary/10 text-primary motion-safe:animate-pulse",
  error: "border-destructive bg-destructive/10 text-destructive",
  todo: "border-border bg-muted text-muted-foreground",
};
const STATE_TEXT: Record<AccessStep["state"], string> = { done: "已完成", current: "进行中", error: "出错", todo: "未开始" };

export function AccessSteps({ steps, now }: { steps: AccessStep[]; now: number }) {
  return (
    <ol className="grid gap-3 sm:grid-cols-4 sm:gap-2" aria-label="接入进度">
      {steps.map((s, i) => (
        <li key={s.key} aria-current={s.state === "current" || s.state === "error" ? "step" : undefined} className="relative flex gap-3 sm:flex-col sm:items-center sm:gap-1.5 sm:text-center">
          {i > 0 && <span aria-hidden className={`absolute top-3.5 right-1/2 hidden h-0.5 w-[calc(100%+0.5rem)] sm:block ${steps[i - 1]!.state === "done" ? "bg-success/60" : "bg-border"}`} />}
          <span className={`relative z-10 grid size-7 shrink-0 place-items-center rounded-full border-2 text-xs font-semibold ${DOT[s.state]}`}>
            {s.state === "done" ? <Check className="size-4" /> : s.state === "error" ? <AlertTriangle className="size-3.5" /> : i + 1}
          </span>
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className={`text-sm font-medium ${s.state === "todo" ? "text-muted-foreground" : s.state === "error" ? "text-destructive" : "text-foreground"}`}>
              {s.label}
              <span className="sr-only"> ({STATE_TEXT[s.state]})</span>
            </span>
            <span className="text-[11px] leading-snug text-muted-foreground">{s.at ? ago(s.at, now) : s.hint}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}
