import { FOLD_INTO_CARD_POINT, bridgeConvs, type BridgeConvs } from "@hx-aioa/protocol";
import { textOf, type Message } from "../../core/chats";
import { shortTime } from "../ChatList";
import { CONV_AVATAR_PX } from "../chat-view";
import { ConvView } from "./ConvView";
import { MessageText } from "./MessageText";
import { useMentionNames } from "./Mentions";
import { SenderAvatar } from "./SenderCard";

// 内联对话里的一条群消息: mine 是我发的, name 是显示名
export type ConvItem = { m: Message; mine: boolean; name: string };

/** 本群已加载消息里的桥接对话 (协议 bridgeConvs 的入参照群消息填)。 */
export const threadConvs = (items: readonly Message[], me: string | undefined): BridgeConvs =>
  bridgeConvs(items.map((m) => ({ seq: m.seq, ts: m.ts, mine: Boolean(me && m.by === me), from: m.source.id, ...(m.mentions ? { mentions: m.mentions } : {}), ...(m.reply ? { replySeq: m.reply.seq } : {}), ...(m.deleted ? { deleted: true } : {}) })));

function ConvText({ m }: { m: Message }) {
  const names = useMentionNames(m.channel ?? "", m.mentions);
  return <MessageText text={textOf(m)} names={names} />;
}

/** 切点 ui.chat.message.fold-into-card 的界面 (#861, core 是协议 bridgeConvs): 我 @ 桥接 Agent 的那条, 补充与它这一回合的回复画成一段对话, 每段带头像与名字, 默认只露最新一段。 */
export function BridgeConv({ items }: { items: ConvItem[] }) {
  return (
    <div data-point={FOLD_INTO_CARD_POINT}>
      <ConvView segs={items.map(({ m, mine, name }) => ({ key: m.id, name: mine ? "我" : name, mine, time: shortTime(m.ts), avatar: <SenderAvatar m={m} mine={mine} name={name} size={CONV_AVATAR_PX} />, body: <ConvText m={m} /> }))} />
    </div>
  );
}
