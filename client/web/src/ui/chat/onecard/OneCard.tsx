import type { PresenceEntry } from "@hx-aioa/protocol";
import { DshIcon, StateDot, type StateDotState } from "@hx/ui/agent";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Card, CardContent } from "@hx/ui/ui/card";
import { useState } from "react";
import { NavLink } from "../../../app/nav-link";
import { composeBus } from "../../../core/compose-bus";
import { shortTime } from "../../ChatList";
import { MessageSlot } from "../../pview/MessageSlot";
import { AgentFace } from "../AgentFace";
import { RelinkButton, TurnConvChat, useMentionDeliveries } from "../MentionDelivery";
import { TopicRefText } from "../TopicRefText";
import { topicHref, topicWhen } from "../topic/parts";
import { KitLinkRef } from "../ui25810/RefChip";
import { linkRefs } from "../ui25810/refs";
import { Convo } from "./Convo";
import { AGENT_VIA_TEXT, CARD_STATE_TEXT, cardView, type CardState, type CardView, type OneCardGroup, type SysEntry, type TopicDelta } from "./model";

// #2340 一件事一张卡 二版 (切点 ui.chat.flow.card, core 是 model.ts 的 oneCardRows / cardView): 锚消息下面一张卡:
// 头行每个 Agent 一行 "谁 接了 · 状态 pill · 多久前" (等你确认 / 出错 就是这个 pill, 不再画大块卡点); 出错时头行下一行人话 + 再 @;
// 产出胶囊 (PR, issue, 议题); 对话按时间直接画出来 (Convo, 全文不截); 系统噪音收在 系统 N 条; 看完整对话 打开回合卡同一个会话嵌窗。
// 能收起的只有整张卡与系统一栏 (主人定的规矩), 聊天内容不折。
// 确认中 (#2403) 仍在跑 (点在动), 用提醒色与 进行中 分开
const BADGE: Record<CardState, "info" | "success" | "destructive" | "warning"> = { run: "info", check: "warning", done: "success", error: "destructive", wait: "warning" };
const SYS_TEXT: Record<SysEntry["kind"], string> = { delivery: "送达", error: "出错", receipt: "回执", echo: "转发", note: "提示", steps: "操作" };
const SYS_DOT: Record<NonNullable<SysEntry["tone"]> | "none", StateDotState> = { danger: "error", success: "done", muted: "idle", none: "idle" };
const TOPIC_NO = /议题\s*#\s*(\d{4,})/g;
const CHIPS_MAX = 6;
const FOOT_BTN = "h-6 px-1.5 text-xs font-normal text-sem-text-muted first:-ml-1.5 last:-mr-1.5";

export function StateBadge({ state, label, title }: { state: CardState; label?: string; title?: string | undefined }) {
  return (
    <Badge variant="outline" dot={BADGE[state]} live={state === "run" || state === "check"} className="shrink-0" title={title} data-card-state={state}>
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

/** 系统一栏的明细 (送达, 重试, 回执, 出错回执, 转发回显, 操作步数) 与插件挂在锚下的东西 (如自动分类)。 */
function SystemList({ list, seq, mine }: { list: SysEntry[]; seq: number; mine: boolean }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-lg bg-sem-muted/40 px-2.5 py-2" data-card-system="">
      <ol className="flex flex-col gap-1">
        {list.map((p) => (
          <li key={p.key} className="flex min-w-0 items-start gap-2 text-xs leading-relaxed" data-sys={p.kind}>
            <StateDot state={SYS_DOT[p.tone ?? "none"]} className="mt-1 shrink-0" />
            <span className="w-10 shrink-0 tabular-nums text-sem-text-muted">{p.at ? shortTime(p.at) : ""}</span>
            <span className="shrink-0 text-sem-text-muted">{SYS_TEXT[p.kind]}</span>
            <span className="min-w-0 flex-1 break-words">
              <span className="font-medium text-sem-text">{p.who}</span>
              <span className={p.tone === "danger" ? "text-sem-danger" : "text-sem-text-muted"}> {p.text}</span>
            </span>
          </li>
        ))}
      </ol>
      <MessageSlot seq={seq} mine={mine} />
    </div>
  );
}

function Head({ v, channel, seq }: { v: CardView; channel: string; seq: number }) {
  return (
    <>
      {v.lines.map((l) => (
        <div key={l.id} className="flex min-w-0 items-center gap-1.5 text-sm" data-card-agent={l.id}>
          <AgentFace channel={channel} sourceId={l.id} name={l.name} size="xs" />
          <span className="min-w-0 truncate font-medium text-sem-text" title={l.name}>
            {l.name}
          </span>
          <span className="shrink-0 text-xs text-sem-text-muted">{AGENT_VIA_TEXT[l.via]}</span>
          <StateBadge state={l.state} title={l.live} />
          <span className="ml-auto shrink-0 text-xs tabular-nums text-sem-text-muted">{topicWhen(l.at)}</span>
        </div>
      ))}
      {v.error && (
        <p className="flex min-w-0 items-center gap-1.5 pl-[26px] text-xs text-sem-danger" data-card-error="">
          <span className="min-w-0 truncate" title={`${v.error.who}: ${v.error.text}`}>
            {v.error.who === v.lines[0]?.name || v.lines.length === 1 ? v.error.text : `${v.error.who}: ${v.error.text}`}
          </span>
          {v.error.relink ? (
            <RelinkButton channel={channel} seq={seq} d={v.error.relink} />
          ) : (
            <Button size="xs" variant="link" className="h-auto shrink-0 px-0 text-xs" onClick={() => composeBus.emit({ channel, name: v.error!.who, id: v.error!.id })} data-card-retry="">
              再 @ 一次
            </Button>
          )}
        </p>
      )}
    </>
  );
}

/** 锚消息下面的那张卡; typing 是本群 presence, latest 判断某 Agent 最新一张卡是不是这张 (只有它跟此刻状态)。 */
export function OneCard({ g, channel, mine, typing, latest }: { g: OneCardGroup; channel: string; mine: boolean; typing: readonly PresenceEntry[]; latest: (id: string) => boolean }) {
  const deliveries = useMentionDeliveries(channel, g.anchor.seq, true);
  const v = cardView(g, deliveries, typing, latest);
  const [open, setOpen] = useState(true);
  const [sys, setSys] = useState(false);
  const [conv, setConv] = useState(false);
  return (
    <Card className="mt-1.5 w-[min(36rem,100%)] gap-0 rounded-2xl py-0 text-left shadow-none" data-one-card={g.anchor.seq} data-card-open={open ? "" : undefined}>
      <CardContent className="flex flex-col gap-2 px-3.5 py-3">
        <Head v={v} channel={channel} seq={g.anchor.seq} />
        <Chips text={v.refs} />
        {open && v.convo.length > 0 && (
          <div className="mt-0.5 border-t border-sem-border/60 pt-2.5">
            <Convo list={v.convo} channel={channel} />
          </div>
        )}
        {(v.convo.length > 0 || v.system.length > 0 || v.conv) && (
          <div className="flex min-w-0 flex-wrap items-center gap-x-1 text-xs" data-card-foot="">
            {open && v.system.length > 0 && (
              <Button size="xs" variant="ghost" className={FOOT_BTN} onClick={() => setSys(!sys)} aria-expanded={sys} data-card-system-toggle="">
                系统 {v.system.length} 条
                <DshIcon glyph={sys ? "chevron-down-outline" : "chevron-right-outline"} />
              </Button>
            )}
            <span className="ml-auto flex items-center gap-x-1">
              {open && v.conv && channel && (
                <Button size="xs" variant="ghost" className={FOOT_BTN} onClick={() => setConv(true)} data-card-conv="">
                  看完整对话
                  <DshIcon glyph="chevron-right-outline" />
                </Button>
              )}
              {v.convo.length > 0 && (
                <Button size="xs" variant="ghost" className={FOOT_BTN} onClick={() => setOpen(!open)} aria-expanded={open} data-card-fold="">
                  {open ? "收起" : `展开 ${v.convo.length} 条对话`}
                  <DshIcon glyph={open ? "chevron-up-outline" : "chevron-down-outline"} />
                </Button>
              )}
            </span>
          </div>
        )}
        {open && sys && <SystemList list={v.system} seq={g.anchor.seq} mine={mine} />}
      </CardContent>
      {conv && v.conv && <TurnConvChat channel={channel} conv={v.conv.conv} at={v.conv.seq} {...(v.conv.at ? { turnAt: v.conv.at } : {})} onClose={() => setConv(false)} />}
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
