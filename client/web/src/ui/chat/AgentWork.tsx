import { agentWorkOf, parseProgressCard, POINT_AGENT_WORK, type AgentTodoState, type AgentWork, type CtxChatBot, type ProgressCard, type ViewTone } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Progress } from "@hx/ui/ui/progress";
import { Check, Circle, GitPullRequest, LoaderCircle } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { chats, type Message } from "../../core/chats";
import { EXTERNAL } from "../../core/constants";
import type { KitBadge } from "../kit";
import { KIT_BAR } from "../kit/tone";

const PERCENT = 100;

/** 本群已加载消息里的进度卡与发送者 (切点 ui.chat.agent.work 的入参之一); 卡换内容是同一条消息原地更新, 这里总是最新的。 */
export function useThreadCards(channel: string): { from: string; card: ProgressCard }[] {
  const items = chats.thread(channel)?.items;
  return useMemo(() => cardsOf(items), [items]);
}

/** 一串消息里的进度卡与发送者; 群流, 议题内页与侧栏全局入口共用。 */
export const cardsOf = (items: readonly Message[] | undefined): { from: string; card: ProgressCard }[] =>
  (items ?? []).flatMap((m) => {
    const card = m.kind === "event" && !m.deleted && m.data?.progress ? parseProgressCard(m.data.progress) : null;
    return card ? [{ from: m.source.id, card }] : [];
  });

/** 切点 ui.chat.agent.work (#779): 一个 Agent 在本群做的活, core 是协议 agentWorkOf; 没有进度卡时用服务端给的此刻进度 (#807)。 */
export const workOf = (bot: Pick<CtxChatBot, "id" | "card" | "progress"> | undefined, id: string, cards: readonly { from: string; card: ProgressCard }[], live?: string): AgentWork | null =>
  agentWorkOf({ bot: { id, ...(bot?.card ? { card: bot.card } : {}), ...(bot?.progress ? { progress: bot.progress } : {}) }, cards, ...(live ? { live } : {}) });

// HX-UI 进度条没有 info 档 (primary 落到前景色), 在做的条改用与状态词同一个语义令牌 text-sem-info 对应的 bg-sem-info
const INFO_BAR = "[&>[data-slot=progress-indicator]]:bg-sem-info";
// 进度条定宽 (#799): 条在行的文字列里, 文字列随行尾标签 (工作中 / 需要你看) 变宽变窄, 不定宽几行就一长一短; 放不下时按可用宽度收
const BAR_WIDTH = "w-32 max-w-full shrink";

/** 细进度条, 颜色与状态词同色; 侧栏议题树与右栏议题展开 (#1282) 也用它。 */
export function ToneBar({ ratio, tone, label, className }: { ratio: number; tone: ViewTone; label?: string; className: string }) {
  return <Progress value={ratio * PERCENT} size="sm" tone={KIT_BAR[tone]} aria-label={label} className={tone === "primary" ? `${className} ${INFO_BAR}` : className} />;
}

/** 计划第几步的细进度条, 各行同宽。 */
function WorkProgress({ w, className }: { w: AgentWork; className: string }) {
  return <ToneBar ratio={w.ratio ?? 0} tone={w.state.tone} label={w.step} className={`${BAR_WIDTH} ${className}`} />;
}

export function AgentWorkBar({ w }: { w: AgentWork }) {
  if (w.ratio === undefined) return null;
  return <WorkProgress w={w} className="mt-1.5" />;
}

/** 右栏 Agent 行的次行: "#12 · 第 3/4 步 · 步骤名" (#879); 没有计划时补上标题; 状态只在行尾标签里说一次 (见 agentWorkBadge), 不与在线标签并排两个状态。 */
export function AgentWorkSub({ w }: { w: AgentWork }) {
  const head = w.line.slice(0, w.line.length - w.state.label.length).replace(/\s*·\s*$/, "");
  const text = w.issue !== undefined || head.includes(w.title) ? head : [head, w.title].filter(Boolean).join(" · ");
  return <span data-point={POINT_AGENT_WORK}>{text}</span>;
}

/** 右栏行尾标签: 需要你看与 hxoa 心跳此刻的进度 (#807) 一直显示; 其他状态在 Agent 在线或在干活时显示状态词, 离线时显示离线 (卡已经旧了)。 */
export const agentWorkBadge = (w: AgentWork, online: boolean): KitBadge | null =>
  w.state.key === "blocked" || online || w.fresh ? { text: w.state.label, tone: w.state.tone, ...(w.state.key === "working" ? { live: true } : {}) } : null;

/** 工作中胶囊弹层里一行的下半: #N 标题 (最多两行, 点了开 issue; 没 issue 且标题就是步骤名时不重复), 细进度条, "第 n/m 步 · 步骤名" (#879) 与 PR, 最近检查点或此刻动态。 */
export function AgentWorkDetail({ w }: { w: AgentWork }) {
  const showTitle = w.issue !== undefined || !w.step?.endsWith(w.title);
  const title = showTitle && <span className="line-clamp-2 min-w-0 break-words font-medium text-foreground">{w.title}</span>;
  return (
    <div className="mt-1 flex min-w-0 flex-col gap-1 text-xs" data-point={POINT_AGENT_WORK} data-agent-work={w.state.key}>
      {w.url ? (
        <a href={w.url} {...EXTERNAL} title={w.title} className="relative z-10 flex min-w-0 hover:underline" data-agent-work-issue="">
          {title}
        </a>
      ) : (
        title
      )}
      {/* 第几步加步骤名整句写出, 窄弹层里换行不截断 (#879 验收: 步骤名要读得全) */}
      {w.step && (
        <span className="line-clamp-2 min-w-0 break-words text-foreground tabular-nums" title={w.step} data-agent-work-step="">
          {w.step}
        </span>
      )}
      {(w.step || w.pr) && (
        <div className="flex min-w-0 items-center gap-2">
          {w.step && <WorkProgress w={w} className="min-w-0" />}
          {w.pr && (
            <Button asChild size="xs" variant="outline" className="relative z-10 ml-auto shrink-0">
              <a href={w.pr.url} {...EXTERNAL} data-agent-work-pr="">
                <GitPullRequest />#{w.pr.number}
              </a>
            </Button>
          )}
        </div>
      )}
      {w.todo ? <AgentTodo items={w.todo} /> : w.note && <span className="min-w-0 truncate text-muted-foreground">{w.note}</span>}
      {w.todo && w.note && <span className="min-w-0 truncate text-muted-foreground">{w.note}</span>}
    </div>
  );
}

// To Do 清单 (#827): 已做打勾变淡, 正在做的转圈加粗, 待做空心圈; 项多时只露正在做的前后几项
const TODO_AROUND = 3;
const TODO_ICON: Record<AgentTodoState, ReactNode> = {
  done: <Check aria-hidden className="size-3.5 shrink-0 text-sem-success" />,
  now: <LoaderCircle aria-hidden className="size-3.5 shrink-0 animate-spin text-sem-info motion-reduce:animate-none" />,
  todo: <Circle aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />,
};
const TODO_TEXT: Record<AgentTodoState, string> = { done: "text-muted-foreground", now: "font-medium text-foreground", todo: "text-muted-foreground" };

function AgentTodo({ items }: { items: NonNullable<AgentWork["todo"]> }) {
  const at = Math.max(0, items.findIndex((t) => t.state === "now"));
  const from = Math.max(0, at - TODO_AROUND);
  const to = Math.min(items.length, at + TODO_AROUND + 1);
  return (
    <ol className="flex min-w-0 flex-col gap-1" data-agent-todo="">
      {from > 0 && <li className="pl-5 text-muted-foreground">{`已做 ${from} 项`}</li>}
      {items.slice(from, to).map((t, i) => (
        <li key={from + i} className="flex min-w-0 items-center gap-1.5" data-todo={t.state}>
          {TODO_ICON[t.state]}
          <span className={`min-w-0 truncate ${TODO_TEXT[t.state]}`}>{t.text}</span>
        </li>
      ))}
      {to < items.length && <li className="pl-5 text-muted-foreground">{`还有 ${items.length - to} 项`}</li>}
    </ol>
  );
}
