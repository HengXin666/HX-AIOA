import { Button } from "@hx/ui/ui/button";
import { TOPIC_UNSORTED_ATTACH, TOPIC_UNSORTED_HINT, TOPIC_UNSORTED_TITLE, type TopicUnsortedItem } from "@hx-aioa/protocol";
import { Inbox, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { usePresence } from "../../../app/hooks";
import { topicFilter, TOPIC_FILTERS, TOPIC_TONE, type TopicFilter } from "../../../core/topic-model";
import { topics, useTopics } from "../../../core/topics";
import { textOf } from "../../../core/chats";
import { KitChips, KitError, KitLoading, KitNameDialog, KitQuiet, KitRow, KitRowGroup, KitSection, kitToast, KIT_DOT } from "../../kit";
import { openTopic, topicHref, TOPIC_ICON, TOPIC_POINT, topicPeople, topicWhen, WhoStack } from "./parts";
import { RailWorkers } from "./RailWorkers";
import { useChatInfoLook } from "../ui25810/look";
import { topicDoneHead, TopicRefRow } from "../ui25810/TopicResult";
import { UnsortedAttach } from "./UnsortedAttach";

/** 切点 ui.chat.topic.unsorted 的 core: 议题列表下 "未归类" 一组, 本群没挂议题的派活 (服务端拼好状态句), 不自动开议题; 行尾 挂到议题 (#2594); 同安卓 TopicUnsortedView。 */
function UnsortedGroup({ channel, items }: { channel: string; items: TopicUnsortedItem[] }) {
  const [pick, setPick] = useState<TopicUnsortedItem | null>(null);
  return (
    <div className="contents" data-point={TOPIC_POINT.unsorted}>
      <KitSection title={TOPIC_UNSORTED_TITLE} count={items.length} summary={TOPIC_UNSORTED_HINT}>
        <KitRowGroup empty={false}>
          {items.map((i) => (
            <KitRow
              key={i.gid}
              size="sm"
              media={<Inbox />}
              icon
              title={i.name}
              sub={i.line}
              attrs={{ "data-unsorted": i.gid }}
              actions={
                <Button size="xs" variant="outline" onClick={() => setPick(i)} data-unsorted-attach={i.gid}>
                  {TOPIC_UNSORTED_ATTACH}
                </Button>
              }
            />
          ))}
        </KitRowGroup>
      </KitSection>
      {pick && <UnsortedAttach channel={channel} item={pick} onClose={() => setPick(null)} />}
    </div>
  );
}

// 列表里每个进行中的议题先取一页消息 (最新一句, 参与者, 未读); 最多这么多个
const PREVIEW_MAX = 10;

/** 切点 ui.chat.topic.rail 的 core (#832): 右栏 议题 页签; 顺序照服务端 topic.list.order, 筛选 进行中 / 已结 / 全部, + 新议题。 */
export function TopicRail({ channel, current }: { channel: string; current?: number }) {
  useTopics();
  const pres = usePresence(channel);
  const [filter, setFilter] = useState<TopicFilter>("open");
  const [err, setErr] = useState<string | null>(null);
  const [naming, setNaming] = useState(false);
  // #25810: 已结的行在新版式下写结论重点一句 + issue / PR 胶囊 (同群流卡), 不再是一行截断的 "结论: 已完成: …"; 进行中照旧
  const look = useChatInfoLook();
  const list = topics.list(channel);
  const load = () => {
    setErr(null);
    void topics.load(channel).catch((e: Error) => setErr(e.message));
  };
  useEffect(load, [channel]);
  const opens = list?.topics.filter((t) => t.status === "open").slice(0, PREVIEW_MAX) ?? [];
  const key = opens.map((t) => t.id).join(",");
  useEffect(() => {
    for (const t of opens) if (!topics.detail(t.id)) void topics.open(channel, t.id).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channel, key]);
  const shown = list ? topicFilter(list.topics, filter) : [];
  const counts: Record<TopicFilter, number | undefined> = { open: list ? topicFilter(list.topics, "open").length : undefined, closed: list ? topicFilter(list.topics, "closed").length : undefined, all: undefined };
  const create = async (title: string) => {
    const t = await topics.create(channel, { title, goal: title });
    kitToast.success("议题已开");
    openTopic(channel, t.id);
  };
  return (
    <div className="flex flex-col gap-2 px-4 py-3" data-point={TOPIC_POINT.rail}>
      <div className="flex items-center gap-2">
        <KitChips label="议题筛选" options={TOPIC_FILTERS.map((f) => ({ ...f, count: counts[f.value] }))} value={filter} onChange={(v) => setFilter(v ?? "open")} />
        <Button size="xs" className="ml-auto shrink-0" onClick={() => setNaming(true)} data-topic-new="">
          <Plus />
          新议题
        </Button>
      </div>
      {err ? (
        <KitError title="议题没取到" reason={err} onRetry={load} />
      ) : !list ? (
        <KitLoading rows={3} />
      ) : !shown.length ? (
        <KitQuiet icon={<TOPIC_ICON />} hint={filter === "open" ? "右键一条消息 \"拉出议题\", 或点 + 新议题" : undefined}>
          {filter === "open" ? "还没有进行中的议题。" : filter === "closed" ? "还没有结了的议题。" : "这个群还没有议题。"}
        </KitQuiet>
      ) : (
        <KitRowGroup>
          {shown.map((t) => {
            const d = topics.detail(t.id);
            const last = d?.messages.at(-1);
            const people = topicPeople(t, []);
            const unread = topics.unread(t);
            const head = look !== "now" && t.status !== "open" ? topicDoneHead(t) : null;
            const line = head ? undefined : t.status !== "open" ? (t.card.conclusion ? `结论: ${t.card.conclusion}` : t.card.goal) : last ? `${last.source.name}: ${textOf(last).split("\n")[0]}` : (t.card.now ?? t.card.goal);
            return (
              <KitRow
                key={t.id}
                title={t.title}
                media={<span aria-hidden className="size-2 rounded-full" style={{ background: KIT_DOT[TOPIC_TONE[t.status]] }} />}
                dim={t.status !== "open"}
                active={t.id === current}
                lines={1}
                wrap={!!head}
                sub={line}
                below={
                  <>
                    {head && (
                      <>
                        <p className="text-sm leading-relaxed break-words text-sem-text" data-topic-headline="">
                          {head.headline}
                        </p>
                        <TopicRefRow room={channel} refs={head.refs} nos={head.nos} className="relative z-10 mt-1" />
                      </>
                    )}
                    <span className="mt-1 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                      <WhoStack room={channel} people={people} max={3} />
                      <span className="min-w-0 truncate">
                        {t.count} 条 · {t.status === "open" ? topicWhen(t.last) : `${topicWhen(t.last)} 结`}
                      </span>
                    </span>
                    {t.status === "open" && <RailWorkers channel={channel} topic={t.id} people={people} typing={pres.typing} />}
                  </>
                }
                badges={unread > 0 ? [{ text: String(unread), tone: "primary" }] : unread < 0 ? [{ text: "新", tone: "primary" }] : undefined}
                href={topicHref(channel, t.id)}
                arrow={false}
                attrs={{ "data-topic-row": String(t.id) }}
              />
            );
          })}
        </KitRowGroup>
      )}
      {list?.unsorted.length ? <UnsortedGroup channel={channel} items={list.unsorted} /> : null}
      <KitNameDialog open={naming} onClose={() => setNaming(false)} title="新议题" description="议题跟群走, 群里的人都看得到" placeholder="这件事叫什么" confirm="开议题" onSubmit={create} />
    </div>
  );
}
