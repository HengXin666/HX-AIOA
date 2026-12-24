import { agentWorkOf, topicWorkersOf, type CtxChatBot, type PresenceEntry, type ProgressCard } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { ChevronRight } from "lucide-react";
import { useSyncExternalStore } from "react";
import { useChatBots } from "../../../core/ctx";
import { Emitter } from "../../../core/emitter";
import type { Who } from "../../../core/topic-model";
import { KIT_BADGE, KIT_DOT } from "../../kit";
import { agentGlance, type AgentGlance } from "../../shell/agent-glance";
import { AgentFace } from "../AgentFace";
import { ToneBar, useThreadCards, workOf } from "../AgentWork";

// 切点 ui.chat.topic.rail (#1282): 右栏议题行下 "N 个在干活" 点开, 列出议题里在干活的 Agent 与各自进度; 展开了哪些议题记在本机
const OPEN_KEY = "aioa.topic.rail.workers";
const openChanged = new Emitter<void>();
const readOpen = (): string => localStorage.getItem(OPEN_KEY) ?? "[]";
const openSet = (raw: string): Set<number> => {
  try {
    return new Set(JSON.parse(raw) as number[]);
  } catch {
    return new Set();
  }
};
function flip(id: number): void {
  const s = openSet(readOpen());
  if (!s.delete(id)) s.add(id);
  localStorage.setItem(OPEN_KEY, JSON.stringify([...s]));
  openChanged.emit();
}

type Worker = { id: string; name: string; g: AgentGlance };

/** 议题里在干活的: 参与者或议题成员里, presence 说在工作中的, 或 hxoa 心跳此刻有进度的; 进度先取心跳, 再取它最新的进度卡。 */
function workersOf(topic: number, people: readonly Who[], bots: readonly CtxChatBot[], typing: readonly PresenceEntry[], cards: readonly { from: string; card: ProgressCard }[]): Worker[] {
  const now = Date.now();
  const busy = new Map(topicWorkersOf(typing, now).map((w) => [w.id, w.name]));
  const ids = new Set([...people.map((p) => p.id), ...bots.filter((b) => b.topic === topic).map((b) => b.id)]);
  const out: Worker[] = [];
  for (const id of ids) {
    const bot = bots.find((b) => b.id === id);
    const fresh = bot?.progress && bot.progress.state !== "done" ? bot.progress : undefined;
    if (!busy.has(id) && !fresh) continue;
    const live = typing.find((p) => p.id === id)?.work?.live;
    const w = fresh ? agentWorkOf({ bot: { id, progress: fresh }, cards: [], ...(live ? { live } : {}) }) : workOf(bot, id, cards, live);
    const name = bot?.name ?? busy.get(id) ?? people.find((p) => p.id === id)?.name ?? id;
    out.push({ id, name, g: agentGlance({ line: "", tone: "primary" }, w, live) });
  }
  return out;
}

/** 议题行常驻下方的展开区: 收起时一排状态色点加 "N 个在干活", 展开后每个 Agent 一行: 头像, 名字, 着色状态, 当前进度与进度条。 */
export function RailWorkers({ channel, topic, people, typing }: { channel: string; topic: number; people: readonly Who[]; typing: readonly PresenceEntry[] }) {
  const bots = useChatBots(channel) ?? [];
  const cards = useThreadCards(channel);
  const open = openSet(useSyncExternalStore((fn) => openChanged.on(fn), readOpen)).has(topic);
  const list = workersOf(topic, people, bots, typing, cards);
  if (!list.length) return null;
  return (
    <div className="mt-1 flex min-w-0 flex-col gap-1" data-rail-workers={String(topic)}>
      <Button
        size="xs"
        variant="ghost"
        className="relative z-10 -ml-1.5 h-6 w-fit gap-1 px-1.5 text-xs text-muted-foreground"
        aria-expanded={open}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          flip(topic);
        }}
        data-rail-workers-toggle=""
      >
        <ChevronRight className={`transition-transform motion-reduce:transition-none ${open ? "rotate-90" : ""}`} />
        <span className="flex items-center gap-0.5">
          {list.map((w) => (
            <span key={w.id} aria-hidden className="size-1.5 rounded-full" style={{ background: KIT_DOT[w.g.tone] }} />
          ))}
        </span>
        {list.length} 个在干活
      </Button>
      {open && (
        <ul className="flex min-w-0 flex-col gap-2 border-l border-border pl-2.5">
          {list.map((w) => (
            <li key={w.id} className="flex min-w-0 items-start gap-2" data-rail-worker={w.id} data-rail-state={w.g.tone}>
              <AgentFace channel={channel} sourceId={w.id} name={w.name} size="xs" />
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="min-w-0 truncate text-xs font-medium text-foreground">{w.name}</span>
                  <Badge variant="outline" dot={KIT_BADGE[w.g.tone]} live={w.g.live} className="ml-auto shrink-0">
                    {w.g.label}
                  </Badge>
                </span>
                {w.g.line && (
                  <span className="min-w-0 truncate text-xs text-muted-foreground" title={w.g.line}>
                    {w.g.line}
                  </span>
                )}
                {w.g.ratio !== undefined && <ToneBar ratio={w.g.ratio} tone={w.g.tone} label={w.g.line} className="h-1 w-full" />}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
