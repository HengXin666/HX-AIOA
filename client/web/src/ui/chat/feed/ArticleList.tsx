import { ArticleRow } from "@hx/ui/ui/article-row";
import { Separator } from "@hx/ui/ui/separator";
import { StatActions } from "@hx/ui/ui/stat-actions";
import { Fragment } from "react";
import type { Message } from "../../../core/chats";
import { feedReadHref } from "../../../core/feed-expand";
import type { FeedEntry } from "../../../core/feed-items";
import { articleByline, articleImages, articleStats, batchOf, readText, singleIn } from "./article-parts";
import type { FeedActions } from "./feed-actions";

// 文章 频道 (#896, 切点 ui.feed.article.row): 单列文章流, 一条 = HX-UI ArticleRow: 作者行, 两行标题, 三行摘要, 右侧单图 (封面) 或下方三图 (正文有三张以上图时),
// 计数行 赞同 / 群里 / 收藏 + 右侧 "N 分钟读完"; 条目之间只用分隔线, 不套卡片。整行是进阅读页的链接 (中键开新标签页), 点 群里 进阅读页并滚到 群里聊这条
const COLUMN = "mx-auto w-full max-w-[600px]";
const GRID_MIN = 3;

function media(e: FeedEntry) {
  const imgs = articleImages(e.article!.body);
  if (imgs.length >= GRID_MIN) return { kind: "grid" as const, images: imgs.map((src) => ({ src, alt: "" })) };
  if (e.cover) return { kind: "single" as const, node: <img src={e.cover.url} alt={e.cover.alt ?? ""} loading="lazy" referrerPolicy="no-referrer" /> };
  return undefined;
}

export function ArticleList({ channel, list, all, msgs, act, onTalk }: { channel: string; list: FeedEntry[]; all: FeedEntry[]; msgs: Message[]; act: FeedActions; onTalk: (e: FeedEntry) => void }) {
  return (
    <div className={COLUMN} data-feed-articles>
      {list.map((e, i) => (
        <Fragment key={e.key}>
          {i > 0 && <Separator />}
          <div onContextMenu={act.open(e)}>
            <ArticleRow
              data-feed-article={e.key}
              byline={articleByline(e, batchOf(e, msgs))}
              title={e.title}
              summary={e.summary}
              media={media(e)}
              actions={<StatActions items={articleStats({ channel, e, msgs, single: singleIn(e, all), act, onTalk: () => onTalk(e) })} />}
              aside={readText(e.article!.minutes)}
              href={feedReadHref(channel, e.key)}
            />
          </div>
        </Fragment>
      ))}
    </div>
  );
}
