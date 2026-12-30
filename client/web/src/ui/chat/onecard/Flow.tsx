import { ctxWorkOf, type PresenceEntry } from "@hx-aioa/protocol";
import { Fragment, useMemo, type ReactNode } from "react";
import { useChatBots } from "../../../core/ctx";
import type { Message } from "../../../core/chats";
import { startsRun, UnreadLine } from "../../chat-view";
import type { MessageActions } from "../../MessageItem";
import { MessageSlot } from "../../pview/MessageSlot";
import { OneCardActs } from "./Convo";
import { latestCards, oneCardRows } from "./model";
import { OneCard, TopicDeltaRow } from "./OneCard";

// #2340 群流 "一件事一张卡" (外观 → 群聊信息 → 群流 选 一件事一张卡 时由 Conversation 用): 分组只问 model.ts 的 oneCardRows,
// 锚消息照常经 draw 画成 MessageItem, 卡挂在它气泡下面 (card); 议题卡画成变化一行; 其余消息照旧。不用桥接框与回合挪位 (卡已经把一件事收在一处)
type Draw = (m: Message, head: boolean, card?: ReactNode) => ReactNode;

// act: 卡里每条气泡自己的菜单 (#2394), 同群流普通消息的回复 / 转发 / 多选
export function OneFlow({ channel, rows, all, typing, me, unread, draw, act }: { channel: string; rows: readonly Message[]; all: readonly Message[]; typing: readonly PresenceEntry[]; me?: string; unread?: number; draw: Draw; act?: MessageActions }) {
  const bots = useChatBots(channel);
  const working = useMemo(() => new Set(typing.flatMap((t) => (t.topic && ctxWorkOf(t, Date.now()).state === "working" ? [t.topic] : []))), [typing]);
  const out = useMemo(() => oneCardRows(rows, all, { names: (id) => bots?.find((b) => b.id === id)?.name, working }), [rows, all, bots, working]);
  const latest = useMemo(() => latestCards(out), [out]);
  let prev: Message | undefined;
  return (
    <OneCardActs.Provider value={act ?? null}>
      {out.map((r) => {
        const m = r.kind === "card" ? r.g.anchor : r.kind === "msg" ? r.m : r.d.m;
        const line = unread !== undefined && m.seq === unread && <UnreadLine />;
        if (r.kind === "topic") {
          prev = undefined;
          return (
            <Fragment key={m.id}>
              {line}
              <TopicDeltaRow d={r.d} />
            </Fragment>
          );
        }
        const head = startsRun(prev && { sender: prev.source.id, ts: prev.ts, broken: prev.deleted !== undefined }, { sender: m.source.id, ts: m.ts });
        prev = r.kind === "card" ? undefined : m;
        const mine = Boolean(me && m.by === me);
        return (
          <Fragment key={m.id}>
            {line}
            {r.kind === "card" ? draw(m, head, <OneCard g={r.g} channel={channel} mine={mine} typing={typing} latest={(id) => latest.get(id) === m.seq} />) : draw(m, head)}
            {r.kind === "msg" && !m.deleted && <MessageSlot seq={m.seq} mine={mine} />}
          </Fragment>
        );
      })}
    </OneCardActs.Provider>
  );
}
