import { POINT_MESSAGE_TOPICREF, POINT_MESSAGE_TOPICREF_CARD, type TopicRef } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { useState } from "react";
import { useTopicRefBody, useTopicRefLook } from "../../core/appearance";
import { chats, titleOf } from "../../core/chats";
import { topicLocal, useTopicRef } from "../../core/topic-refs";
import { topics } from "../../core/topics";
import { copyText, KitTopicRef, KitTopicRefCard } from "../kit";
import { link } from "../../app/router";

// 正文里一段 议题#号 (#1782, 切点 ui.chat.message.topicref): 看得到的按外观里选的版式画 (#1838 起默认 分类 + 短标题), 点了进议题页 (可跨群); 还没查到, 不存在, 看不到的群一律原样文字
// 悬浮卡 (#1838, 切点 ui.chat.message.topicref.card): 只用画胶囊时已有的数据; 内容段由 外观 → 议题引用 决定, 开了也只读本地, 本地没有时点一下才取一次
export const TOPIC_REF_TEXT = /^议题 ?#[1-9]\d{0,8}$/;
const LOAD_LIMIT = 1;

function CardBody({ value }: { value: TopicRef }) {
  const [busy, setBusy] = useState(false);
  const t = topicLocal(value.id);
  if (!t)
    return (
      <span className="flex items-center gap-2 text-sem-text-muted">
        内容还没加载过
        <Button size="xs" variant="outline" className="ml-auto" disabled={busy} onClick={() => (setBusy(true), void topics.open(value.room, value.id, undefined, LOAD_LIMIT).finally(() => setBusy(false)))}>
          点一下加载
        </Button>
      </span>
    );
  const now = t.status === "open" ? t.card.now : t.card.conclusion;
  return (
    <dl className="grid grid-cols-[2.5rem_minmax(0,1fr)] gap-x-2 gap-y-1">
      <dt className="text-sem-text-muted">目标</dt>
      <dd className="line-clamp-3 break-words">{t.card.goal}</dd>
      {now && (
        <>
          <dt className="text-sem-text-muted">{t.status === "open" ? "现在" : "结论"}</dt>
          <dd className="line-clamp-3 break-words">{now}</dd>
        </>
      )}
    </dl>
  );
}

export function TopicRefCard({ value }: { value: TopicRef }) {
  const meta = chats.meta(value.room);
  const body = useTopicRefBody();
  const href = link("chat", value.room, "topic", String(value.id));
  return (
    <KitTopicRefCard
      value={value}
      room={meta ? titleOf(meta) : undefined}
      body={body === "local" ? <CardBody value={value} /> : undefined}
      actions={
        <>
          <Button size="xs" asChild>
            <a href={href}>打开议题</a>
          </Button>
          <Button size="xs" variant="outline" onClick={() => copyText(`议题#${value.id}`, "议题引用")}>
            复制引用
          </Button>
        </>
      }
    />
  );
}

export function TopicRefText({ text }: { text: string }) {
  const ref = useTopicRef(Number(text.slice(text.indexOf("#") + 1)));
  const look = useTopicRefLook();
  if (!ref) return <span>{text}</span>;
  return <KitTopicRef value={ref} look={look} href={link("chat", ref.room, "topic", String(ref.id))} point={POINT_MESSAGE_TOPICREF} card={<div data-point={POINT_MESSAGE_TOPICREF_CARD}><TopicRefCard value={ref} /></div>} />;
}
