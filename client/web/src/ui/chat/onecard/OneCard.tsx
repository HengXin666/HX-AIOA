import type { PresenceEntry } from "@hx-aioa/protocol";
import { Disclosure, DshIcon, StateDot, type StateDotState } from "@hx/ui/agent";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Card, CardContent } from "@hx/ui/ui/card";
import { useState } from "react";
import { NavLink } from "../../../app/nav-link";
import { composeBus } from "../../../core/compose-bus";
import { shortTime } from "../../ChatList";
import { MessageSlot } from "../../pview/MessageSlot";
import { AgentFace } from "../AgentFace";
import { useMentionDeliveries } from "../MentionDelivery";
import { TopicRefText } from "../TopicRefText";
import { topicHref, topicWhen } from "../topic/parts";
import { KitLinkRef } from "../ui25810/RefChip";
import { linkRefs } from "../ui25810/refs";
import { CARD_STATE_TEXT, cardView, type CardState, type OneCardGroup, type ProcEntry, type TopicDelta } from "./model";

// #2340 一件事一张卡 (切点 ui.chat.flow.card, core 是 model.ts 的 oneCardRows / cardView): 锚消息下面一张卡, 固定几行:
// 每个 Agent 一行 "谁 接了 · 状态 · 多久前" + 一句在做 / 结论; 产出胶囊 (PR, issue, 议题); 卡点 (只在要人出手时); 过程 N 条 (点开才看)
const DOT: Record<CardState, StateDotState> = { run: "ongoing", done: "done", error: "error", wait: "warning" };
const BADGE: Record<CardState, "info" | "success" | "destructive" | "warning"> = { run: "info", done: "success", error: "destructive", wait: "warning" };
const PROC_TEXT: Record<ProcEntry["kind"], string> = { add: "补充", reply: "回复", receipt: "回执", delivery: "送达", error: "出错", echo: "转发" };
const PROC_DOT: Record<NonNullable<ProcEntry["tone"]> | "none", StateDotState> = { danger: "error", success: "done", muted: "idle", none: "idle" };
const TOPIC_NO = /议题\s*#\s*(\d{4,})/g;
const CHIPS_MAX = 6;

export function StateBadge({ state, label }: { state: CardState; label?: string }) {
  return (
    <Badge variant="outline" dot={BADGE[state]} live={state === "run"} className="shrink-0" data-card-state={state}>
      {label ?? CARD_STATE_TEXT[state]}
    </Badge>
  );
}

/** 产出胶囊: 卡里提到的 PR / issue (GitHub 状态色) 与 议题#号 (议题引用胶囊, 状态色), 去重, 最多 CHIPS_MAX 个。 */
function Chips({ text, skip }: { text: string; skip?: number }) {
  const refs = linkRefs(undefined, text);
  const topics = [...new Set([...text.matchAll(TOPIC_NO)].map((m) => Number(m[1])))].filter((n) => n !== skip);
  if (!refs.length && !topics.length) return null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1 text-xs" data-card-chips="">
      {refs.slice(0, CHIPS_MAX).map((r) => (
        <KitLinkRef key={`${r.kind}${r.n}`} value={r} />
      ))}
      {topics.slice(0, Math.max(0, CHIPS_MAX - refs.length)).map((n) => (
        <TopicRefText key={n} text={`议题#${n}`} />
      ))}
    </div>
  );
}

function Process({ list, seq, mine }: { list: ProcEntry[]; seq: number; mine: boolean }) {
  const [open, setOpen] = useState(false);
  if (!list.length) return null;
  return (
    <Disclosure open={open} onOpenChange={setOpen} title="过程" count={`${list.length} 条`} icon={<DshIcon glyph="checklist-outline" />} className="text-xs" data-slot="card-process">
      <ol className="flex flex-col gap-1.5 py-1" data-card-process="">
        {list.map((p) => (
          <li key={p.key} className="flex min-w-0 items-start gap-2 text-xs leading-relaxed" data-proc={p.kind}>
            <StateDot state={PROC_DOT[p.tone ?? "none"]} className="mt-1 shrink-0" />
            <span className="w-11 shrink-0 tabular-nums text-sem-text-muted">{p.at ? shortTime(p.at) : ""}</span>
            <span className="shrink-0 text-sem-text-muted">{PROC_TEXT[p.kind]}</span>
            <span className="min-w-0 flex-1 text-sem-text">
              <span className="font-medium">{p.who}</span>
              <span className={`line-clamp-2 ${p.tone === "danger" ? "text-sem-danger" : "text-sem-text-muted"}`}>{p.text}</span>
            </span>
          </li>
        ))}
      </ol>
      {/* 插件挂在锚下面的东西 (如自动分类的评审件, 切点 chat.message) 也收在这里 */}
      <MessageSlot seq={seq} mine={mine} />
    </Disclosure>
  );
}

/** 锚消息下面的那张卡; typing 是本群 presence, latest 判断某 Agent 最新一张卡是不是这张 (只有它跟此刻状态)。 */
export function OneCard({ g, channel, mine, typing, latest }: { g: OneCardGroup; channel: string; mine: boolean; typing: readonly PresenceEntry[]; latest: (id: string) => boolean }) {
  const deliveries = useMentionDeliveries(channel, g.anchor.seq, true);
  const v = cardView(g, deliveries, typing, latest);
  return (
    <Card className="mt-1.5 w-[min(34rem,100%)] gap-0 rounded-2xl py-0 text-left shadow-none" data-one-card={g.anchor.seq}>
      <CardContent className="flex flex-col gap-2.5 px-3.5 py-3">
        {v.lines.map((l) => (
          <div key={l.id} className="flex min-w-0 flex-col gap-1" data-card-agent={l.id}>
            <div className="flex min-w-0 items-center gap-1.5 text-sm">
              <AgentFace channel={channel} sourceId={l.id} name={l.name} size="xs" />
              <span className="min-w-0 truncate font-medium text-sem-text">{l.name}</span>
              <span className="shrink-0 text-xs text-sem-text-muted">{l.asked ? "接了" : "跟进"}</span>
              <StateBadge state={l.state} />
              <span className="ml-auto shrink-0 text-xs tabular-nums text-sem-text-muted">{topicWhen(l.at)}</span>
            </div>
            {l.summary && (
              <p className="flex min-w-0 gap-1.5 pl-[26px] text-sm leading-relaxed" title={l.summary}>
                <span className="shrink-0 text-xs leading-6 text-sem-text-muted">{l.summaryKind === "doing" ? "在做" : l.summaryKind === "result" ? "结论" : "状态"}</span>
                <span className={`line-clamp-2 min-w-0 ${l.state === "error" ? "text-sem-danger" : "text-sem-text"}`}>{l.summary}</span>
              </p>
            )}
          </div>
        ))}
        <Chips text={v.refs} />
        {v.block && (
          <div className={`flex min-w-0 items-start gap-2 rounded-lg px-2.5 py-2 text-sm ${v.block.tone === "wait" ? "bg-sem-warning/12" : "bg-sem-danger/12"}`} data-card-block={v.block.tone}>
            <DshIcon glyph={v.block.tone === "wait" ? "question-outline" : "warning-outline"} className={`mt-0.5 shrink-0 ${v.block.tone === "wait" ? "text-sem-warning" : "text-sem-danger"}`} />
            <span className="min-w-0 flex-1 leading-relaxed">
              <span className="font-medium">{v.block.tone === "wait" ? "等你确认" : "卡住了"}</span>
              <span className="text-sem-text-muted">{v.block.tone === "wait" ? ` · ${v.block.who}: ` : " · "}</span>
              <span className="text-sem-text">{v.block.text}</span>
            </span>
            {v.block.retry && (
              <Button size="xs" variant="outline" className="shrink-0" onClick={() => composeBus.emit({ channel, name: v.block!.retry!.name, id: v.block!.retry!.id })} data-card-retry="">
                再 @ 一次
              </Button>
            )}
          </div>
        )}
        <Process list={v.process} seq={g.anchor.seq} mine={mine} />
      </CardContent>
    </Card>
  );
}

const TOPIC_TONE: Record<string, CardState> = { 已结: "done", 在干: "run", 等你确认: "wait", 进行中: "run", 待实测: "wait", 已放弃: "error" };
const toneOf = (w: string): CardState | "idle" => TOPIC_TONE[w] ?? "idle";
function Word({ w, old }: { w: string; old?: boolean }) {
  const t = toneOf(w);
  if (old || t === "idle") return <span className={`shrink-0 text-xs ${old ? "text-sem-text-muted line-through decoration-sem-text-muted/60" : "text-sem-text"}`}>{w}</span>;
  return <StateBadge state={t} label={w} />;
}

/** 议题变化一行 (#2340): 议题名 · 旧状态 → 新状态 + 产出胶囊 + 进入议题 ›; 目标 / 现在整段只在议题页。 */
export function TopicDeltaRow({ d }: { d: TopicDelta }) {
  const t = d.topic;
  const text = [t.card.conclusion ?? "", t.card.now ?? ""].join("\n");
  return (
    <div id={`m-${d.m.seq}`} className="aioa-rise mt-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-sem-border/70 bg-sem-card/60 px-3 py-2 text-sm" data-topic-delta={t.id}>
      <DshIcon glyph="checklist-outline" className="shrink-0 text-sem-text-muted" />
      <span className="min-w-0 max-w-full shrink">
        <TopicRefText text={`议题#${t.id}`} />
      </span>
      <span className="flex shrink-0 items-center gap-1.5">
        {d.from && (
          <>
            <Word w={d.from} old />
            <DshIcon glyph="chevron-right-outline" className="text-sem-text-muted" />
          </>
        )}
        <Word w={d.to} />
      </span>
      <span className="min-w-0">
        <Chips text={[...t.links.map((l) => l.url.replace(/.*\/(pull|issues)\/(\d+).*/, (_, k: string, n: string) => `${k === "pull" ? "PR" : "issue"} #${n}`)), text].join("\n")} skip={t.id} />
      </span>
      <span className="ml-auto flex shrink-0 items-center gap-2 text-xs text-sem-text-muted">
        {topicWhen(d.m.ts)}
        <Button size="xs" variant="ghost" className="text-info" asChild data-topic-go="">
          <NavLink href={topicHref(t.room, t.id)}>
            进入议题
            <DshIcon glyph="chevron-right-outline" />
          </NavLink>
        </Button>
      </span>
    </div>
  );
}
