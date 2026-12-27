import type { Topic, TopicLink } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@hx/ui/ui/collapsible";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import { NavLink } from "../../../app/nav-link";
import { KitAgentCard, KitChevron, KitTopicRef } from "../../kit";
import { TOPIC_TONE, topicCount, topicStatusText } from "../../../core/topic-model";
import { topicHref, topicPeopleCount, topicWhen, WhoStack } from "../topic/parts";
import type { Who } from "../../../core/topic-model";
import { KitLinkRef } from "./RefChip";
import { headlineOf, linkRefs, topicNos, type RefState } from "./refs";
import type { ChatInfoLook } from "./look";

// #25810 提案 HX-UI KitTopicResult (安卓同名), 群流里的议题卡在三种版式下的画法; 外壳仍是 KitAgentCard (同一张卡, 尺寸不变: 26rem, py-3.5 pr-4 pl-5, gap-2.5)
// 已结: 重点一句 (14px 500 前景色, 整句换行不截断) → 关联 (issue / PR / 议题 胶囊, 可点) → 细节 (卡片版折叠 "结论全文", 完整版铺开, 紧凑版不画, 进议题看) → 参与者 · 条数 · 看过程
// 进行中: 目标 / 现在照旧, 多一行关联
type Card = Topic["card"] & { headline?: string };
type Links = (TopicLink & { state?: RefState })[];

export function TopicResult({ topic: t, status, people, kind, look, go }: { topic: Topic; status: Topic["status"]; people: Who[]; kind: "card" | "end"; look: ChatInfoLook; go: string }) {
  const [open, setOpen] = useState(false);
  const card = t.card as Card;
  const done = kind === "end" || t.status !== "open";
  const text = done ? (card.conclusion ?? card.goal) : [card.goal, card.now ?? ""].join(" ");
  const refs = linkRefs(t.links as Links, text);
  const nos = topicNos(text).filter((n) => n !== t.id);
  const h = headlineOf(done ? (card.conclusion ?? card.goal) : card.goal, done ? card.headline : undefined);
  const refRow = (refs.length > 0 || nos.length > 0) && (
    <div className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1.5 text-sm" data-topic-refs="">
      <span className="mr-1 text-xs text-muted-foreground">关联</span>
      {refs.map((r) => (
        <KitLinkRef key={`${r.kind}${r.n}`} value={r} />
      ))}
      {nos.map((n) => (
        <KitTopicRef key={n} value={{ id: n, room: t.room, title: `议题 #${n}`, status: "done" }} look="compact" href={topicHref(t.room, n)} />
      ))}
    </div>
  );
  const foot = (
    <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
      <WhoStack room={t.room} people={people} />
      <span className="min-w-0 truncate">
        {topicCount(topicPeopleCount(t, people), t.count)} · {topicWhen(t.last)}
      </span>
      <Button size="xs" variant="ghost" className="ml-auto shrink-0 text-info" asChild data-topic-go="">
        <NavLink href={topicHref(t.room, t.id)}>
          {go}
          <ChevronRight />
        </NavLink>
      </Button>
    </div>
  );
  const body = done ? (
    <>
      <p className="text-sm leading-relaxed font-medium text-foreground" data-topic-headline="">
        {h.headline}
      </p>
      {refRow}
      {look === "full" && <p className="text-sm leading-relaxed text-muted-foreground" data-topic-detail="">{h.rest}</p>}
      {look === "card" && h.rest !== h.headline && (
        <Collapsible open={open} onOpenChange={setOpen}>
          <CollapsibleTrigger asChild>
            <Button variant="ghost" size="xs" className="-ml-2 text-sem-text-muted" data-topic-more="">
              <KitChevron open={open} />
              {open ? "收起" : "结论全文"}
            </Button>
          </CollapsibleTrigger>
          <CollapsibleContent>
            <p className="pt-1 text-sm leading-relaxed text-muted-foreground" data-topic-detail="">{h.rest}</p>
          </CollapsibleContent>
        </Collapsible>
      )}
      {foot}
    </>
  ) : (
    <>
      <p className="text-sm text-muted-foreground">
        目标: <span className="text-foreground">{card.goal}</span>
      </p>
      {card.now && look !== "compact" && (
        <p className="text-sm text-muted-foreground">
          现在: <span className="text-foreground">{card.now}</span>
        </p>
      )}
      {refRow}
      {foot}
    </>
  );
  return <KitAgentCard wrapTitle title={t.title} state={{ label: topicStatusText(status), tone: TOPIC_TONE[status], live: status === "open" }} body={body} />;
}
