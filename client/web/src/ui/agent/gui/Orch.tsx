import type { AgOrchStatus } from "@hx-aioa/protocol";
import { Markdown, type ToolView, type ToolViewProps, type ToolViews } from "@hx/ui/agent";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { ArrowUpLeft, ChevronRight, CornerDownLeft, CornerDownRight, Lock, Network } from "lucide-react";
import { AgentIcon } from "../../kit";
import { useState } from "react";
import { agentName, ORCH_ACTIVE, ORCH_DOT, ORCH_LABEL, ORCH_RESULT, ORCH_SPAWN, spawnChild, spawnInfo, TXT_ORCH_RESULT, TXT_SPAWNING, TXT_SUBAGENT, type OrchChild } from "../../../agentgui/orch";
import { useOrch } from "../../../agentgui/orch-hooks";
import type { Tool } from "../../../agentgui/reduce";
import { ClientIcon } from "./ClientIcon";
import { useGui } from "./ctx";
import { NavLink } from "../../../app/nav-link";
import { sessionLink } from "./parts";

// 跨 CLI 编排 (#192) 的界面, 对齐 t3code:
// - 父会话顶部的子 Agent 状态条 (ProviderSubagentBar 的父会话一侧), 子会话顶部 "由 X 派出" + 回到父会话 (delegatedFrom)
// - 时间线里 spawn_agent 调用画成子 Agent 卡片, 回流消息画成 "子 Agent 结果" (不当用户消息)
const DOT_BG: Record<string, string> = { info: "bg-info", warning: "bg-warning", success: "bg-success", destructive: "bg-destructive", muted: "bg-muted-foreground/50" };
const BAR = "flex h-9 shrink-0 items-center gap-2 border-b px-3 text-xs";
export const TXT_OPEN_CHILD = "打开子会话";

const spawnOf = (call: ToolViewProps["call"]) => {
  const t = call.meta?.acp as Tool | undefined;
  return t ? spawnInfo(t) : {};
};

function Dot({ status }: { status: AgOrchStatus }) {
  return <span aria-hidden className={`inline-block size-2 shrink-0 rounded-full ${DOT_BG[ORCH_DOT[status]]} ${ORCH_ACTIVE.has(status) ? "animate-pulse" : ""}`} />;
}

export function OrchBadge({ status }: { status: AgOrchStatus }) {
  return (
    <Badge variant="outline" dot={ORCH_DOT[status]} live={ORCH_ACTIVE.has(status)} data-status={status}>
      {ORCH_LABEL[status]}
    </Badge>
  );
}

function KidChip({ kid }: { kid: OrchChild }) {
  const { host } = useGui();
  return (
    <NavLink
      href={sessionLink(host, kid.id)}
      title={`${kid.agent} · ${kid.title} · ${ORCH_LABEL[kid.status]}`}
      className="flex h-6 max-w-64 shrink-0 items-center gap-1.5 rounded-md border bg-card px-2 text-foreground hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <Dot status={kid.status} />
      <ClientIcon of={kid.info ?? kid.agent} className="size-3.5" />
      <span className="shrink-0 font-medium">{kid.agent}</span>
      {kid.title && <span className="min-w-0 truncate text-muted-foreground">{kid.title}</span>}
      <span className={`shrink-0 ${kid.status === "waiting_approval" ? "text-warning" : kid.status === "error" ? "text-destructive" : "text-muted-foreground"}`}>{ORCH_LABEL[kid.status]}</span>
    </NavLink>
  );
}

// 子会话: 由谁派出, 回到父会话
function DelegatedBar() {
  const { host } = useGui();
  const p = useOrch().parent;
  if (!p) return null;
  return (
    <div role="region" aria-label="派出来源" data-testid="orch-delegated" className={BAR}>
      <CornerDownRight className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="flex shrink-0 items-center gap-1 text-muted-foreground">
        由
        <ClientIcon of={p.info ?? p.agent} className="size-3.5" />
        <span className="font-medium text-foreground">{p.agent || TXT_SUBAGENT}</span>
        派出
      </span>
      {p.info?.title && <span className="min-w-0 truncate text-muted-foreground">· {p.info.title}</span>}
      <span className="hidden shrink-0 text-muted-foreground lg:inline">自己干活, 做完结果交回父会话</span>
      <Button asChild size="sm" variant="ghost" className="ml-auto h-7 shrink-0 text-xs">
        <NavLink href={sessionLink(host, p.sid)}>
          <ArrowUpLeft />
          回到父会话
        </NavLink>
      </Button>
    </div>
  );
}

// 父会话: 派出的子 Agent 一排, 点一个跳到它的子会话
export function OrchBar() {
  const o = useOrch();
  if (o.parent) return <DelegatedBar />;
  if (!o.kids.length) return null;
  const n = (s: AgOrchStatus) => o.kids.filter((k) => k.status === s).length;
  const sum = (["running", "waiting_approval", "error", "done"] as const).filter((s) => n(s) > 0).map((s) => `${n(s)} ${ORCH_LABEL[s]}`);
  return (
    <div role="region" aria-label={TXT_SUBAGENT} data-testid="orch-bar" className={BAR}>
      <Network className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="shrink-0 font-medium text-foreground">{TXT_SUBAGENT}</span>
      <span className="shrink-0 tabular-nums text-muted-foreground">{sum.join(" · ")}</span>
      <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-1">
        {o.kids.map((k) => (
          <KidChip key={k.id} kid={k} />
        ))}
      </div>
    </div>
  );
}

// spawn_agent 调用 -> 子 Agent 卡片: 名称, 任务, 状态, 结果摘要, 跳到子会话
function SpawnBody({ call }: ToolViewProps) {
  const { host } = useGui();
  const o = useOrch();
  const s = spawnOf(call);
  const kid = spawnChild(s, o.kids);
  const status: AgOrchStatus | null = kid?.status ?? (call.status === "error" ? "error" : null);
  const name = kid?.agent ?? agentName(s.agent, o.list) ?? TXT_SUBAGENT;
  const err = status === "error" ? (kid?.err ?? s.err ?? call.error) : undefined;
  return (
    <div data-testid="orch-spawn" className="flex flex-col gap-2 rounded-lg border bg-card p-3 text-sm">
      <div className="flex min-w-0 items-center gap-2">
        <ClientIcon of={kid?.info ?? name} className="size-4" />
        <span className="shrink-0 font-medium text-foreground">{name}</span>
        {(kid?.title || s.title) && <span className="min-w-0 truncate text-muted-foreground">{kid?.title || s.title}</span>}
        <span className="ml-auto shrink-0">
          {status ? (
            <OrchBadge status={status} />
          ) : (
            <Badge variant="outline" dot="info" live>
              {TXT_SPAWNING}
            </Badge>
          )}
        </span>
      </div>
      {s.task && <p className="line-clamp-3 text-xs whitespace-pre-wrap text-muted-foreground">{s.task}</p>}
      {kid?.result && status === "done" && <p className="line-clamp-2 text-xs text-foreground">结果: {kid.result.split("\n").find((l) => l.trim())}</p>}
      {err && <p className="line-clamp-2 text-xs text-destructive">{err}</p>}
      {kid && (
        <Button asChild size="sm" variant="outline" className="h-7 self-start text-xs">
          <NavLink href={sessionLink(host, kid.id)}>
            {TXT_OPEN_CHILD}
            <ChevronRight />
          </NavLink>
        </Button>
      )}
    </div>
  );
}

// 回流消息: 哪几个子 Agent 交回, 交回的原文
function ResultBody({ call }: ToolViewProps) {
  const o = useOrch();
  const ids = Array.isArray(call.args?.children) ? (call.args.children as string[]) : [];
  const kids = ids.map((id) => o.kids.find((k) => k.id === id)).filter((k): k is OrchChild => Boolean(k));
  const text = String(call.args?.text ?? "");
  return (
    <div data-testid="orch-result" className="flex flex-col gap-2 rounded-lg border bg-card p-3 text-sm">
      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <CornerDownLeft className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="mr-1 font-medium text-foreground">{TXT_ORCH_RESULT}</span>
        {kids.map((k) => (
          <KidChip key={k.id} kid={k} />
        ))}
      </div>
      <div className="max-h-80 overflow-auto text-sm">
        <Markdown>{text || "(没有文字结果)"}</Markdown>
      </div>
    </div>
  );
}

const always = () => true;
const spawnView: ToolView = {
  icon: <AgentIcon />,
  title: () => `派出${TXT_SUBAGENT}`,
  summary: (call) => {
    const s = spawnOf(call);
    return s.title ?? s.task?.split("\n")[0] ?? "";
  },
  pinned: always,
  defaultOpen: always,
  Body: SpawnBody,
};
const resultView: ToolView = {
  icon: <CornerDownLeft />,
  title: () => TXT_ORCH_RESULT,
  summary: (call) => {
    const n = Array.isArray(call.args?.children) ? call.args.children.length : 0;
    return n ? `${n} 个${TXT_SUBAGENT}交回` : "";
  },
  pinned: always,
  defaultOpen: always,
  Body: ResultBody,
};

export const ORCH_VIEWS: ToolViews = { [ORCH_SPAWN]: spawnView, [ORCH_RESULT]: resultView };

// 父会话时间线: 回流的 "子 Agent 结果" 单独一条, 不要轮次头 ("已处理 · 1 次调用") 和底部操作条 (重试 / 用时)
// 类名要原样写全 (Tailwind 按源码字面量生成)
export const ORCH_LIST_CLASS =
  "[&_[data-slot=assistant-message]:has([data-testid=orch-result])>[data-slot=turn-header]]:hidden [&_[data-slot=assistant-message]:has([data-testid=orch-result])>div:last-child]:hidden";

// 子会话默认只读 (t3code 子线程的输入框换成只读条): 由父会话的 Agent 指挥; 点 "接管" 后本次打开期间可直接发消息 (结果照样能被父会话取回)
const taken = new Set<string>();
// child: 这个会话是被派出的子会话 (调用处在 OrchCtx 外, 由它传进来)
export function useChildLock(sid: string, child: boolean): [boolean, () => void] {
  const [, bump] = useState(0);
  const locked = child && !taken.has(sid);
  return [locked, () => (taken.add(sid), bump((n) => n + 1))];
}

export function ChildReadOnly({ onTakeOver }: { onTakeOver: () => void }) {
  const { host } = useGui();
  const o = useOrch();
  const self = o.list?.self;
  const p = o.parent;
  if (!p) return null;
  return (
    <div role="region" aria-label="子会话只读" data-testid="orch-readonly" className="flex min-h-12 w-full flex-wrap items-center gap-2 rounded-xl border bg-muted/40 px-3 py-2 text-sm">
      <Lock className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 text-muted-foreground">
        由 <span className="font-medium text-foreground">{p.agent || TXT_SUBAGENT}</span> 指挥的子会话, 做完结果自动交回父会话
      </span>
      {self && <OrchBadge status={self.status} />}
      <Button asChild size="sm" variant="ghost" className="h-7 text-xs">
        <NavLink href={sessionLink(host, p.sid)}>
          <ArrowUpLeft />
          回到父会话
        </NavLink>
      </Button>
      <Button size="sm" variant="outline" className="h-7 text-xs" onClick={onTakeOver} data-testid="orch-takeover">
        接管
      </Button>
    </div>
  );
}
