import { feedArticleHeadings } from "@hx-aioa/protocol";
import { Markdown } from "@hx/ui/agent";
import { chartFences } from "@hx/ui/agent/chart";
import { ArticleReader } from "@hx/ui/ui/article-reader";
import { Byline } from "@hx/ui/ui/byline";
import { Button } from "@hx/ui/ui/button";
import { NextUp } from "@hx/ui/ui/next-up";
import { Separator } from "@hx/ui/ui/separator";
import { StatActions } from "@hx/ui/ui/stat-actions";
import { Toc } from "@hx/ui/ui/toc";
import { ExternalLink, ThumbsDown } from "lucide-react";
import { Children, isValidElement, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useChats } from "../../../app/hooks";
import { link } from "../../../app/router";
import { chats, titleOf, type Message } from "../../../core/chats";
import { EXTERNAL } from "../../../core/constants";
import { feedRead } from "../../../core/feed-expand";
import { feedEntries, type FeedEntry } from "../../../core/feed-items";
import { feedSignals } from "../../../core/feed-signals";
import { Composer } from "../../Composer";
import { KitQuiet, kitToast } from "../../kit";
import { PageHeader } from "../../kit/Panes";
import { articleByline, articleStats, batchOf, readText, singleIn } from "./article-parts";
import { quoteLine, Talk, talkOf } from "./FeedDetail";
import { useFeedActions } from "./feed-actions";

// 阅读页 (#896, 切点 ui.feed.reader): #/chat/<群>/article/<条目 id>, 会话列表让出位置; 页头 返回信息流 + 群名, 页头底边阅读进度;
// core: HX-UI ArticleReader (正文栏 680px, 左目录只列 H2 跟随高亮, 右竖排 赞同 / 群里 / 收藏; 窄了变单栏, 目录进抽屉), 正文 Markdown size="article" (中文加粗默认开, ```chart 画成图表);
// 文末 计数 + 打开原文 / 少推这类, "群里聊这条" (本群引用这篇的消息) 与带引用的输入框 (同 #887 短讯详情), 接着读下一篇 (滚到底继续拉直接进入)
const SEC = "sec-";
const TALK_ID = "feed-talk";
let talkNext = false;

/** 从列表的 "群里" 点进来: 打开后直接滚到 群里聊这条。 */
export function readAndTalk(channel: string, key: string): void {
  talkNext = true;
  feedRead(channel, key);
}

const useSignals = () => useSyncExternalStore((fn) => feedSignals.changed.on(fn), () => feedSignals.version);

function plain(n: ReactNode): string {
  return Children.toArray(n)
    .map((c) => (typeof c === "string" || typeof c === "number" ? String(c) : isValidElement<{ children?: ReactNode }>(c) ? plain(c.props.children) : ""))
    .join("");
}

export default function ArticleView({ channel, id }: { channel: string; id: string }) {
  useChats();
  useSignals();
  const act = useFeedActions(channel);
  const meta = chats.meta(channel);
  const thread = chats.thread(channel);
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const talkRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    void chats.loadThread(channel).catch((e: Error) => kitToast.error(e.message));
  }, [channel]);
  const msgs = thread?.items ?? [];
  const all = useMemo(() => feedEntries(msgs), [msgs]);
  useEffect(() => {
    void feedSignals.load(channel).catch(() => undefined);
  }, [channel]);
  const articles = all.filter((e) => e.article);
  const at = articles.findIndex((e) => e.key === id);
  const e = at >= 0 ? articles[at] : undefined;
  const next = at >= 0 ? articles[at + 1] : undefined;
  const missing = thread?.synced && !e;
  useEffect(() => {
    if (missing && thread?.more) void chats.loadThread(channel);
  }, [missing, thread?.more, channel]);
  useEffect(() => {
    if (!e) return;
    act.opened(e.key);
    if (talkNext) talkRef.current?.scrollIntoView();
    else scroller?.scrollTo({ top: 0 });
    talkNext = false;
  }, [e?.key, scroller]); // eslint-disable-line react-hooks/exhaustive-deps

  const head = <PageHeader title={meta ? titleOf(meta) : channel} sub="信息流" back={link("chat", channel)} />;
  if (!e)
    return (
      <div className="flex h-full min-h-0 flex-col">
        {head}
        <KitQuiet>{missing && !thread?.more ? "这篇文章不在这个群里了" : "正在取这篇文章"}</KitQuiet>
      </div>
    );
  return <Reader key={e.key} channel={channel} e={e} next={next} all={all} msgs={msgs} act={act} head={head} scroller={scroller} setScroller={setScroller} talkRef={talkRef} />;
}

function Reader({ channel, e, next, all, msgs, act, head, scroller, setScroller, talkRef }: { channel: string; e: FeedEntry; next?: FeedEntry; all: FeedEntry[]; msgs: Message[]; act: ReturnType<typeof useFeedActions>; head: ReactNode; scroller: HTMLDivElement | null; setScroller: (el: HTMLDivElement | null) => void; talkRef: React.MutableRefObject<HTMLElement | null> }) {
  const meta = chats.meta(channel);
  const body = e.article!.body;
  const heads = useMemo(() => feedArticleHeadings(body), [body]);
  const toc = heads.map((label, i) => ({ id: `${SEC}${i + 1}`, label }));
  const batch = batchOf(e, msgs);
  const single = singleIn(e, all);
  const noise = feedSignals.get(channel, e.key).label === "noise";
  const toTalk = () => talkRef.current?.scrollIntoView({ behavior: "smooth" });
  const stats = articleStats({ channel, e, msgs, single, act, onTalk: toTalk });
  const components = useMemo(
    () => ({
      h2: ({ children }: { children?: ReactNode }) => {
        const i = heads.indexOf(plain(children).trim());
        return <h2 id={i >= 0 ? `${SEC}${i + 1}` : undefined}>{children}</h2>;
      },
    }),
    [heads],
  );
  const send = (text: string, mentions: string[]) => {
    chats.send(channel, single ? text : `${quoteLine(e)}\n${text}`, { mentions, ...(batch ? { reply: batch } : {}) });
    return Promise.resolve();
  };
  const by = articleByline(e, batch);
  const footer = (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-2">
        <StatActions items={stats} />
        {e.url && (
          <Button size="sm" variant="ghost" asChild>
            <a href={e.url} {...EXTERNAL}>
              <ExternalLink />
              打开原文
            </a>
          </Button>
        )}
        <Button size="sm" variant="ghost" aria-pressed={noise} onClick={() => act.toggleLabel(e.key, "noise")}>
          <ThumbsDown />
          {noise ? "已少推这类" : "少推这类"}
        </Button>
      </div>
      <Separator />
      <section ref={talkRef} id={TALK_ID} className="flex flex-col gap-3" data-feed-talk>
        <h2 className="text-base font-semibold">群里聊这条</h2>
        <Talk msgs={talkOf(e, msgs, single)} />
        <Composer key={e.key} channel={channel} meta={meta} reply={null} onClearReply={() => undefined} placeholder="说点什么, 会带上这篇发到群里" intercept={(t, m) => send(t, m)} />
      </section>
      {next && (
        <NextUp
          title={next.title}
          summary={next.summary}
          meta={[next.source, readText(next.article!.minutes)]}
          thumb={next.cover ? <img src={next.cover.url} alt="" referrerPolicy="no-referrer" /> : undefined}
          onEnter={() => feedRead(channel, next.key)}
          pullToEnter
          hint=""
          scrollContainer={scroller ?? undefined}
        />
      )}
    </div>
  );
  return (
    <div className="flex h-full min-h-0 flex-col" data-feed-reader={e.key}>
      {head}
      <div ref={setScroller} className="min-h-0 flex-1 overflow-y-auto">
        {scroller && (
          <ArticleReader
            title={e.title}
            byline={<Byline avatar={by.avatar} name={by.name} meta={[...by.meta, readText(e.article!.minutes)]} />}
            hero={e.cover ? <img src={e.cover.url} alt={e.cover.alt ?? ""} referrerPolicy="no-referrer" /> : undefined}
            toc={<Toc items={toc} scrollContainer={scroller} hash={false} />}
            rail={<StatActions layout="rail" items={stats} />}
            progress
            footer={footer}
            scrollContainer={scroller}
          >
            <Markdown size="article" fences={chartFences} components={components}>
              {body}
            </Markdown>
          </ArticleReader>
        )}
      </div>
    </div>
  );
}
