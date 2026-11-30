import type { CloudRunStatus } from "@hx-aioa/protocol";
import { CircleAlert, CircleCheck, CircleDot, CirclePause, Clock3, Loader2, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { RUN_TEXT, RUN_TONE } from "./runs";
import type { Tone } from "./util";

// 状态小标签 (#187): 不要描边徽章, 用淡底色 + 同色字 + 小图标, 深浅色都清楚
const TONE: Record<Tone, string> = {
  success: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
  info: "bg-sky-500/10 text-sky-600 dark:text-sky-400",
  warning: "bg-amber-500/10 text-amber-600 dark:text-amber-400",
  destructive: "bg-red-500/10 text-red-600 dark:text-red-400",
  muted: "bg-muted text-muted-foreground",
};

export function StatusPill({ tone, icon: Icon, spin, title, children }: { tone: Tone; icon?: LucideIcon; spin?: boolean; title?: string; children: ReactNode }) {
  return (
    <span title={title} className={`inline-flex h-5 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium leading-none tabular-nums ${TONE[tone]}`}>
      {Icon && <Icon className={`size-3 ${spin ? "animate-spin" : ""}`} />}
      {children}
    </span>
  );
}

const RUN_ICON: Record<CloudRunStatus, LucideIcon> = {
  running: Loader2,
  done: CircleCheck,
  error: CircleAlert,
  interrupted: CirclePause,
  timeout: Clock3,
};

/** 一条发送的完成情况 */
export function RunStatus({ status }: { status: CloudRunStatus }) {
  return (
    <StatusPill tone={RUN_TONE[status]} icon={RUN_ICON[status]} spin={status === "running"}>
      {RUN_TEXT[status]}
    </StatusPill>
  );
}

/** 只要一个点的状态 (实时连接等) */
export function StatusDot({ tone, live, children }: { tone: Tone; live?: boolean; children: ReactNode }) {
  return (
    <StatusPill tone={tone} icon={live ? undefined : CircleDot}>
      {live && (
        <span className="relative flex size-1.5">
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-current opacity-60" />
          <span className="relative inline-flex size-1.5 rounded-full bg-current" />
        </span>
      )}
      {children}
    </StatusPill>
  );
}
