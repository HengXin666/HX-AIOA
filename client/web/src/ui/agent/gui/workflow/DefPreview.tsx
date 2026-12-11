import { Button } from "@hx/ui/ui/button";
import { CalendarClock, CircleDot, GitPullRequest, Hand, Hourglass, MessageCircleQuestion, Plus, SquareTerminal, Workflow } from "lucide-react";
import { AgentIcon } from "../../../kit";
import { AnimatePresence, m } from "motion/react";
import { spring } from "@hx/ui/motion";
import type { ReactNode } from "react";
import { STEP_ZH, TRIGGER_ZH, type WfStepKind } from "../../../../agentgui/workflow";
import { ADD_KINDS, ADD_TRIGGERS, type AddKind, type AddTrigger, type WfPreview } from "../../../../agentgui/workflow-edit";

export const KIND_ICON: Record<WfStepKind, ReactNode> = { command: <SquareTerminal />, agent: <AgentIcon />, ask: <MessageCircleQuestion />, sleep: <Hourglass />, wait: <Hourglass /> };
const TRIGGER_ICON: Record<AddTrigger, ReactNode> = { manual: <Hand />, schedule: <CalendarClock />, issues: <CircleDot />, pullRequests: <GitPullRequest /> };
const NODE_R = 9;
const GAP = 34;

/** 编辑时的右侧预览: 名字, 触发器, 步骤轨 (SVG 节点 + 连线); 下面是表单按钮 (加一步, 加触发器), 原文不是 JSON 时置灰 */
export function DefPreview({ def, stale, canForm, onAddStep, onAddTrigger }: { def?: WfPreview; stale?: boolean; canForm: boolean; onAddStep: (k: AddKind) => void; onAddTrigger: (k: AddTrigger) => void }) {
  const plan = def?.plan ?? [];
  const h = Math.max(1, plan.length) * GAP;
  return (
    <aside className={`flex flex-col gap-4 rounded-xl border bg-card p-3 transition-opacity ${stale ? "opacity-60" : ""}`} aria-label="预览">
      <div className="flex min-w-0 items-center gap-2">
        <Workflow className="size-4 shrink-0 text-primary" aria-hidden />
        <div className="flex min-w-0 flex-col">
          <span className="truncate text-sm font-medium">{def ? (def.title ?? def.name) : "预览"}</span>
          <span className="truncate font-mono text-[11px] text-muted-foreground">{def ? (stale ? `${def.name} · 上一次写对的样子` : def.name) : "写对之后这里显示"}</span>
        </div>
      </div>
      {def && (
        <div className="flex flex-wrap gap-1 text-[11px] text-muted-foreground">
          {def.triggers.map((t, i) => (
            <span key={`${t}-${i}`} className="inline-flex items-center gap-1 rounded-full bg-muted px-1.5 py-px">
              {t}
            </span>
          ))}
        </div>
      )}
      <div className="flex gap-3">
        <svg width={NODE_R * 2 + 4} height={h} viewBox={`0 0 ${NODE_R * 2 + 4} ${h}`} className="shrink-0 text-muted-foreground/50" aria-hidden>
          {plan.length > 1 && <m.line x1={NODE_R + 2} x2={NODE_R + 2} y1={GAP / 2} y2={h - GAP / 2} stroke="currentColor" strokeWidth="2" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.4 }} />}
          <AnimatePresence initial={false}>
            {plan.map((s, i) => (
              <m.circle key={s.name} cx={NODE_R + 2} cy={GAP * i + GAP / 2} r={NODE_R - 2} className="fill-background text-primary" stroke="currentColor" strokeWidth="1.6" initial={{ scale: 0 }} animate={{ scale: 1 }} exit={{ scale: 0 }} transition={spring.bouncy} style={{ originX: `${NODE_R + 2}px`, originY: `${GAP * i + GAP / 2}px` }} />
            ))}
          </AnimatePresence>
        </svg>
        <ol className="flex min-w-0 flex-1 flex-col" aria-label="步骤预览">
          {plan.length === 0 && <li className="flex h-[34px] items-center text-xs text-muted-foreground">还没有能预览的步骤</li>}
          <AnimatePresence initial={false}>
            {plan.map((s) => (
              <m.li key={s.name} layout="position" initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} transition={spring.smooth} className="flex h-[34px] min-w-0 items-center gap-2">
                <span className="truncate text-sm">{s.name}</span>
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-muted px-1.5 py-px text-[11px] text-muted-foreground [&_svg]:size-3">
                  {KIND_ICON[s.kind]}
                  {STEP_ZH[s.kind]}
                </span>
              </m.li>
            ))}
          </AnimatePresence>
        </ol>
      </div>
      <FormRow title="加一步" hint={canForm ? undefined : "先把 JSON 改对"}>
        {ADD_KINDS.map((k) => (
          <Button key={k} size="xs" variant="outline" disabled={!canForm} onClick={() => onAddStep(k)} aria-label={`加一步 ${STEP_ZH[k]}`}>
            {KIND_ICON[k]}
            {STEP_ZH[k]}
          </Button>
        ))}
      </FormRow>
      <FormRow title="加触发" hint={canForm ? undefined : "先把 JSON 改对"}>
        {ADD_TRIGGERS.map((k) => (
          <Button key={k} size="xs" variant="outline" disabled={!canForm} onClick={() => onAddTrigger(k)} aria-label={`加触发 ${TRIGGER_ZH[k]}`}>
            {TRIGGER_ICON[k]}
            {TRIGGER_ZH[k]}
          </Button>
        ))}
      </FormRow>
    </aside>
  );
}

function FormRow({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 border-t pt-3">
      <span className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
        <Plus className="size-3" />
        {title}
        {hint && <span className="font-normal">· {hint}</span>}
      </span>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}
