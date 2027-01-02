// 议题内页顶上的议题卡: 收起行与展开卡 (#868 #25810), 从 TopicView 拆出 (行数棘轮)
import { TOPIC_STATE_TEXT, TOPIC_TAG_MAX, TOPIC_TAG_PRESETS, TOPIC_TEXT_MAX, topicTagOf, type Topic, type TopicEdit, type TopicPatch } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { ChevronDown, ChevronUp, Undo2 } from "lucide-react";
import { NavLink } from "../../../app/nav-link";
import { link } from "../../../app/router";
import { chats, textOf } from "../../../core/chats";
import { editValueText, linkLabel, topicEditLine } from "../../../core/topic-model";
import { topics } from "../../../core/topics";
import { KitBlock, KitFold, KitInlineEdit, KitTopicTag, KitRow, KitRowGroup, kitToast } from "../../kit";
import { hostOf, setTopicPinOpen, TOPIC_ICON, topicPeople, topicWhen, WhoStack } from "./parts";
import { Line, TopicTrackRows } from "./TopicChain";
import { TopicThreads } from "./TopicThreads";
import { type ChatInfoView } from "../ui25810/look";
import { topicDoneHead, TopicRefRow } from "../ui25810/TopicResult";
import { KitLinkRef } from "../ui25810/RefChip";
import { linkRefs, type RefState } from "../ui25810/refs";

const UNSET = "未写";

/** 收起时的议题卡 (#868): 一行现在 (没有写目标), 参与者, 消息数与最近更新, 点整行展开。 */
export function PinnedLine({ topic: t, people }: { topic: Topic; people: ReturnType<typeof topicPeople> }) {
  const line = t.card.now ? `现在: ${t.card.now}` : `目标: ${t.card.goal}`;
  return (
    <Button variant="ghost" className="h-auto w-full justify-start gap-2 px-2 py-1.5 font-normal" onClick={() => setTopicPinOpen(true)} aria-label="展开议题卡" data-topic-pin-line={t.id}>
      <TOPIC_ICON />
      <span className="shrink-0 text-sm font-medium">议题卡</span>
      {t.state && <Badge variant="secondary">{TOPIC_STATE_TEXT[t.state]}</Badge>}
      <span className="min-w-0 flex-1 truncate text-left text-sm text-muted-foreground">{line}</span>
      <WhoStack room={t.room} people={people} />
      <span className="ml-1 shrink-0 text-xs text-muted-foreground">
        {t.count} 条消息 · {topicWhen(t.last)}
      </span>
      <span className="flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground">
        展开
        <ChevronDown />
      </span>
    </Button>
  );
}

/** #25810 收起行新画法: 不写 "议题卡 / 现在: / 展开", 整句换行不截断; 已结写结论重点一句 (同群流 KitTopicResult), 下面跟 issue / PR 胶囊; 点句子展开。 */
export function PinnedSummary({ topic: t, people }: { topic: Topic; people: ReturnType<typeof topicPeople> }) {
  const head = t.status !== "open" ? topicDoneHead(t) : null;
  const line = head ? head.headline : (t.card.now ?? t.card.goal);
  return (
    <div className="flex flex-col gap-1 py-0.5" data-topic-pin-line={t.id}>
      <Button variant="ghost" className="h-auto w-full items-start justify-start gap-2 px-2 py-1.5 font-normal whitespace-normal" onClick={() => setTopicPinOpen(true)} aria-label="展开议题卡">
        <TOPIC_ICON className="mt-0.5" />
        {!head && t.state && <Badge variant="secondary">{TOPIC_STATE_TEXT[t.state]}</Badge>}
        <span className={`min-w-0 flex-1 text-left text-sm leading-relaxed break-words ${head ? "font-medium text-foreground" : "text-foreground"}`} data-topic-headline="">
          {line}
        </span>
        <WhoStack room={t.room} people={people} />
        <span className="mt-0.5 ml-1 shrink-0 text-xs text-muted-foreground">
          {t.count} 条消息 · {topicWhen(t.last)}
        </span>
        <ChevronDown className="mt-0.5 text-muted-foreground" />
      </Button>
      {head && <TopicRefRow room={t.room} refs={head.refs} nos={head.nos} className="pb-1 pl-8" />}
    </div>
  );
}

/** 主分类 (#1838): 当前分类块 + 预设一点就换, 也能就地写自己的分类; 清空回到按标题推断 (标 "自动")。 */
function TagLine({ topic: t, save }: { topic: Topic; save: (p: TopicPatch) => Promise<void> }) {
  const tag = topicTagOf(t.title, t.tag);
  return (
    <Line label="分类">
      <span className="flex min-w-0 flex-wrap items-center gap-1.5" data-topic-tag={tag.name}>
        <KitTopicTag tag={tag} className="rounded py-0.5" />
        {tag.auto && <span className="text-xs text-muted-foreground">自动</span>}
        {TOPIC_TAG_PRESETS.filter((p) => p.name !== t.tag).map((p) => (
          <Button key={p.name} size="xs" variant="ghost" onClick={() => void save({ tag: p.name })}>
            {p.name}
          </Button>
        ))}
        <KitInlineEdit label="自定义分类" value={t.tag && !TOPIC_TAG_PRESETS.some((p) => p.name === t.tag) ? t.tag : ""} placeholder="自定义" allowEmpty maxLength={TOPIC_TAG_MAX} onSave={(x) => save({ tag: x.trim() || null })} optimistic className="text-xs" />
        {t.tag && (
          <Button size="xs" variant="ghost" className="text-muted-foreground" onClick={() => void save({ tag: null })}>
            改回自动
          </Button>
        )}
      </span>
    </Line>
  );
}

/** 钉在议题内页顶上的议题卡: 每项点了就地改 (KitInlineEdit), 改卡记录折在卡底, 每条可回退。 */
export function PinnedCard({ topic: t, edits, people, channel, save, look }: { topic: Topic; edits?: TopicEdit[]; people: ReturnType<typeof topicPeople>; channel: string; save: (p: TopicPatch) => Promise<void>; look: ChatInfoView }) {
  // #25810: issue / PR 画成与群流卡同一套状态胶囊 (合入 / 进行中 / 已关一眼看出), 其余链接照旧
  const chips = look === "now" ? [] : linkRefs(t.links as (Topic["links"][number] & { state?: RefState })[], "");
  const plain = look === "now" ? t.links : t.links.filter((l) => !chips.some((r) => r.url === l.url));
  const thread = chats.thread(channel)?.items ?? [];
  const refText = (seq: number) => {
    const m = thread.find((x) => x.seq === seq);
    return m ? `#${seq} ${m.source.name}: ${textOf(m).split("\n")[0]}` : `#${seq}`;
  };
  const text = (label: string, v: string | undefined, key: "goal" | "now" | "story" | "conclusion", must = false) => (
    <Line label={label}>
      <KitInlineEdit label={label} value={v ?? ""} placeholder={UNSET} multiline allowEmpty={!must} maxLength={TOPIC_TEXT_MAX} onSave={(x) => save({ [key]: must ? x : x.trim() || null })} optimistic className="text-sm text-foreground" />
    </Line>
  );
  const log = [...(edits ?? [])].sort((a, b) => b.at - a.at || b.id - a.id);
  // 已被后来的一条回退掉的改动不再给回退键
  const undone = new Set(log.flatMap((e) => (e.reverted ? [e.reverted] : [])));
  const revert = (e: TopicEdit) =>
    void topics.revert(channel, t.id, e.id).then(
      () => kitToast.success(`已回退 ${topicEditLine(e).split(": ")[1] ?? ""}`),
      (x: Error) => kitToast.error(x.message, { retry: () => revert(e) }),
    );
  return (
    <KitBlock title="议题卡" icon={<TOPIC_ICON />} hint="Agent 只读这张卡和议题里的消息 · 点任一项就地改" className="h-auto gap-3 py-4" action={
        <span className="flex items-center gap-2 text-xs text-muted-foreground">
          {t.count} 条 · {topicWhen(t.last)}
          <Button size="xs" variant="ghost" onClick={() => setTopicPinOpen(false)} aria-label="收起议题卡">
            <ChevronUp />
            收起
          </Button>
        </span>
      }>
      <dl className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3 gap-y-2" data-topic-pin={t.id}>
        <TagLine topic={t} save={save} />
        <TopicTrackRows topic={t} save={save} />
        {text("目标", t.card.goal, "goal", true)}
        {text("现在", t.card.now, "now")}
        {text("来龙去脉", t.card.story, "story")}
        {(t.status !== "open" || t.card.conclusion) && text("结论", t.card.conclusion, "conclusion")}
        {t.card.refs.length > 0 && (
          <Line label="引用">
            <span className="flex flex-wrap gap-1.5">
              {t.card.refs.map((s) => (
                <Button key={s} size="xs" variant="secondary" className="max-w-80" title="在群聊中查看" asChild>
                  <NavLink href={link("chat", channel, String(s))}>
                    <span className="truncate">{refText(s)}</span>
                  </NavLink>
                </Button>
              ))}
            </span>
          </Line>
        )}
        {t.links.length > 0 && (
          <Line label="关联">
            <span className="flex flex-wrap items-center gap-1.5" data-topic-links="">
              {chips.map((r) => (
                <KitLinkRef key={r.url} value={r} />
              ))}
              {plain.map((l) => (
                <Button key={l.url} size="xs" variant="outline" className="max-w-80" asChild>
                  <a href={l.url} target="_blank" rel="noreferrer">
                    <span className="truncate">{linkLabel(l)}</span>
                    {/* 带标题时标题盖住了站点, 后面跟灰字真实域名 (#1991) */}
                    {l.title && hostOf(l.url) && <span className="shrink-0 font-normal text-muted-foreground">{hostOf(l.url)}</span>}
                  </a>
                </Button>
              ))}
            </span>
          </Line>
        )}
        <Line label="参与">
          {look === "now" ? (
            <span className="flex min-w-0 items-center gap-2">
              <WhoStack room={channel} people={people} />
              <span className="truncate text-xs text-muted-foreground">
                {people.map((p) => p.name).join(", ")}
                {t.peopleMore ? ` 等 ${people.length + t.peopleMore} 人` : ""}
              </span>
            </span>
          ) : (
            <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1" data-topic-people="">
              <WhoStack room={channel} people={people} />
              {people.map((p) => (
                <span key={p.id} className="text-xs break-words text-foreground">
                  {p.name}
                </span>
              ))}
              {t.peopleMore ? <span className="text-xs text-muted-foreground">等 {people.length + t.peopleMore} 人</span> : null}
            </span>
          )}
        </Line>
      </dl>
      <TopicThreads channel={channel} topic={t.id} last={t.last} acceptance={t.acceptance} />
      {log.length > 0 && (
        <KitFold title="改卡记录" summary={`${log.length} 次 · 最近 ${topicEditLine(log[0]!)}`}>
          <KitRowGroup empty={false}>
            {log.map((e) => (
              <KitRow
                key={e.id}
                size="sm"
                title={topicEditLine(e)}
                sub={`${editValueText(e.field, e.before)} → ${editValueText(e.field, e.after)} · ${topicWhen(e.at)}`}
                lines={2}
                attrs={{ "data-topic-edit": String(e.id) }}
                actions={
                  undone.has(e.id) ? (
                    <span className="text-xs text-muted-foreground">已回退</span>
                  ) : (
                    <Button size="xs" variant="ghost" onClick={() => revert(e)} aria-label={`回退 ${topicEditLine(e)}`}>
                      <Undo2 />
                      回退
                    </Button>
                  )
                }
              />
            ))}
          </KitRowGroup>
        </KitFold>
      )}
    </KitBlock>
  );
}
