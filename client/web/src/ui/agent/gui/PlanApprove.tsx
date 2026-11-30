import { Markdown } from "@hx/ui/agent";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { Kbd } from "@hx/ui/ui/kbd";
import { ChevronDown, Copy, ListChecks } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { dedupeText, optionZh, planActions, planBody, planTitle, TXT_PLAN_GO, TXT_PLAN_REFINE } from "../../../agentgui/perm-text";
import type { Card } from "../../../agentgui/types";
import { useCardKeys, useKeepBottom } from "./perm-hooks";

// 超过这么多行先收起 (t3code ProposedPlanCard 是 20 行 / 900 字)
const FOLD_LINES = 20;
const FOLD_CHARS = 900;

// 计划审批卡 (照 t3code ProposedPlanCard + 计划模式的 "Implement"): 计划正文渲染一次 markdown;
// "开始实施" = 改动逐个审批的那项, 其余允许方式 (自动接受改动, 跳过权限 …) 收在旁边的菜单里; "继续修改" = 留在计划模式
// 想让它怎么改: 在输入框里说, 回车排在这一轮之后发出
export function PlanPermCard({ card, more, busy, onAnswer }: { card: Card; more: number; busy: boolean; onAnswer: (option: string | null) => void }) {
  const md = useMemo(() => dedupeText(card.tool.content), [card.tool.content]);
  const title = planTitle(md);
  const body = title === "计划" ? md : planBody(md);
  const long = body.length > FOLD_CHARS || body.split("\n").length > FOLD_LINES;
  const [open, setOpen] = useState(false);
  const { go, more: others, refine } = planActions(card);
  const box = useRef<HTMLDivElement>(null);
  useKeepBottom(box);
  useCardKeys(busy, {
    enter: go && card.risk !== "high" ? () => onAnswer(go.optionId) : undefined,
    esc: () => onAnswer(refine?.optionId ?? null),
  });
  const copy = () => void navigator.clipboard.writeText(md).then(() => toast.success("已复制计划"), () => toast.error("复制失败"));
  return (
    <div ref={box} data-slot="perm-card" data-plan="" className="mb-1.5 w-full rounded-xl border border-info/60 bg-card p-3" role="alertdialog" aria-label="计划等你确认">
      <div className="flex min-w-0 items-center gap-2">
        <ListChecks className="size-4 shrink-0 text-info" />
        <Badge variant="secondary">计划</Badge>
        <h3 className="min-w-0 flex-1 truncate text-sm font-medium text-foreground" title={title}>
          {title}
        </h3>
        {more > 0 && <span className="shrink-0 text-xs text-muted-foreground">还有 {more} 个</span>}
        <Button size="icon-xs" variant="ghost" aria-label="复制计划" onClick={copy}>
          <Copy />
        </Button>
      </div>
      {body ? (
        <div className={`relative mt-2 overflow-y-auto rounded-lg border bg-background/40 px-3 py-2 ${open ? "max-h-[50vh]" : "max-h-56"}`}>
          <Markdown size="sm">{body}</Markdown>
        </div>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground">Agent 没有附上计划正文, 展开时间线里的计划看一下。</p>
      )}
      {long && (
        <button type="button" className="mt-1 text-xs text-muted-foreground hover:text-foreground" onClick={() => setOpen((v) => !v)}>
          {open ? "收起" : "展开全部"}
        </button>
      )}
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        {go && (
          <div className="inline-flex">
            <Button size="sm" disabled={busy} onClick={() => onAnswer(go.optionId)} className={others.length ? "rounded-r-none" : undefined} title={optionZh(go.name)}>
              {TXT_PLAN_GO}
              <Kbd>Enter</Kbd>
            </Button>
            {others.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" disabled={busy} aria-label="其他实施方式" className="rounded-l-none border-l border-primary-foreground/20 px-1.5">
                    <ChevronDown />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" side="top" className="min-w-56">
                  <DropdownMenuItem onSelect={() => onAnswer(go.optionId)}>{optionZh(go.name)}</DropdownMenuItem>
                  {others.map((o) => (
                    <DropdownMenuItem key={o.optionId} onSelect={() => onAnswer(o.optionId)} className={/bypass|跳过权限/i.test(`${o.name} ${optionZh(o.name)}`) ? "text-destructive" : undefined}>
                      {optionZh(o.name)}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        )}
        <Button size="sm" variant="outline" disabled={busy} onClick={() => onAnswer(refine?.optionId ?? null)}>
          {TXT_PLAN_REFINE} <Kbd>Esc</Kbd>
        </Button>
        <span className="text-xs text-muted-foreground">想怎么改在输入框里说, 回车排在这一轮之后发出</span>
      </div>
    </div>
  );
}
