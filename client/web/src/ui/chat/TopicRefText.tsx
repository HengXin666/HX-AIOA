import { POINT_MESSAGE_TOPICREF } from "@hx-aioa/protocol";
import { useTopicRefLook } from "../../core/appearance";
import { useTopicRef } from "../../core/topic-refs";
import { KitTopicRef } from "../kit";
import { link } from "../../app/router";

// 正文里一段 议题#号 (#1782, 切点 ui.chat.message.topicref): 看得到的按外观里选的版式画 (默认胶囊), 点了进议题页 (可跨群); 还没查到, 不存在, 看不到的群一律原样文字
export const TOPIC_REF_TEXT = /^议题 ?#[1-9]\d{0,8}$/;

export function TopicRefText({ text }: { text: string }) {
  const ref = useTopicRef(Number(text.slice(text.indexOf("#") + 1)));
  const look = useTopicRefLook();
  if (!ref) return <span>{text}</span>;
  return <KitTopicRef value={ref} look={look} href={link("chat", ref.room, "topic", String(ref.id))} point={POINT_MESSAGE_TOPICREF} />;
}
