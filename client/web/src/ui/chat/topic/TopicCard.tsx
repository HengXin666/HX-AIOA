import type { Topic } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { ChevronRight } from "lucide-react";
import { NavLink } from "../../../app/nav-link";
import { useTopics } from "../../../core/topics";
import { textOf, type Message } from "../../../core/chats";
import { TOPIC_TONE, topicCount, topicFace, topicStatusText } from "../../../core/topic-model";
import { KitAgentCard, KitRow, KitRowGroup } from "../../kit";
import { shortTime } from "../../ChatList";
import { useChatInfoLook } from "../ui25810/look";
import { TopicResult } from "../ui25810/TopicResult";
import { topicHref, TOPIC_POINT, topicPeople, topicPeopleCount, topicWhen, WhoStack } from "./parts";

/**
 * 切点 ui.chat.topic.card 的 core (#832): 群流里的议题卡 (目标与现在, 参与者, 条数, 进入议题) 与结论卡 (结论, 看过程);
 * 开议题时从群流收进来的消息折在卡底 ("N 条已收进议题, 展开"), 原消息不动。画成 KitAgentCard, 不画气泡。
 */
export function TopicCard({ topic: t, kind, folded }: { m: Message; topic: Topic; kind: "card" | "end"; folded: readonly Message[] }) {
  useTopics();
  const face = topicFace(t, kind);
  // 议题卡这条本身是系统 "议题" 发的, 不算参与者 (#864)
  const people = topicPeople(t, folded);
  const status = kind === "end" ? (t.status === "open" ? "done" : t.status) : t.status;
  // #25810 效果图: 版式不是 now (线上现状) 时换 KitTopicResult; 收进来的消息折叠照旧只在进行中卡
  const look = useChatInfoLook();
  if (look !== "now")
    return (
      <div className="w-[26rem] max-w-full" data-point={TOPIC_POINT.card} data-topic={t.id} data-topic-kind={kind} data-info-look={look}>
        <TopicResult topic={t} status={status} people={people} kind={kind} look={look} go={face.go} />
      </div>
    );
  return (
    <div className="w-[26rem] max-w-full" data-point={TOPIC_POINT.card} data-topic={t.id} data-topic-kind={kind}>
      <KitAgentCard
        title={t.title}
        state={{ label: topicStatusText(status), tone: TOPIC_TONE[status] }}
        body={
          <>
            {face.lines.map((l) => (
              <p key={l.label} className="line-clamp-3 text-sm text-muted-foreground">
                {l.label}: <span className="text-foreground">{l.text}</span>
              </p>
            ))}
            <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
              <WhoStack room={t.room} people={people} />
              <span className="min-w-0 truncate">
                {topicCount(topicPeopleCount(t, people), t.count)}
                {kind === "card" ? ` · ${topicWhen(t.last)}` : ""}
              </span>
              <Button size="xs" variant="ghost" className="ml-auto shrink-0 text-info" asChild data-topic-go="">
                <NavLink href={topicHref(t.room, t.id)}>
                  {face.go}
                  <ChevronRight />
                </NavLink>
              </Button>
            </div>
          </>
        }
        fold={kind === "card" && folded.length ? `${folded.length} 条已收进议题, 展开` : undefined}
      >
        <KitRowGroup empty={false}>
          {folded.map((f) => (
            <KitRow key={f.id} size="sm" title={textOf(f).split("\n")[0] ?? ""} sub={`${f.source.name} · ${shortTime(f.ts)}`} lines={1} />
          ))}
        </KitRowGroup>
      </KitAgentCard>
    </div>
  );
}
