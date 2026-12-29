import { Badge } from "@hx/ui/ui/badge";
import type { ReactNode } from "react";
import { currentUser } from "../../../core/auth";
import { shortTime } from "../../ChatList";
import { CloudMediaView } from "../../cloudagent/Messages";
import { FileView } from "../../MessageParts";
import { PersonAvatar } from "../../people/PersonAvatar";
import { useMentionNames } from "../Mentions";
import { MessageText } from "../MessageText";
import { SenderAvatar } from "../SenderCard";
import type { ConvEntry } from "./model";

// #2340 二版 卡里的对话: 按时间一条一个气泡, 说话人自己的头像 + 名字 + 时间; 人靠右 (锚之后的写 补充); Agent 转派给 Agent 的 @ 写成胶囊。
// 聊天内容一律原样全文: 不截断, 不折行数, 不收起 (主人定的规矩, 只有整张卡与系统一栏能收); convo.check.tsx 守着这一条
const AVATAR_PX = 24;
type FileRefOf = NonNullable<Extract<ConvEntry["m"], { kind: "event" }>["data"]["file"]>;

/** 纯画法 (convo.check.tsx 直接渲染它): avatar 与 names 由外面给。 */
export function BubbleView({ e, avatar, names }: { e: ConvEntry; avatar: ReactNode; names?: string[] | undefined }) {
  const file = e.m?.kind === "event" ? (e.m.data.file as FileRefOf | undefined) : undefined;
  return (
    <li className={`flex min-w-0 items-start gap-2 ${e.human ? "flex-row-reverse" : ""}`} data-conv-entry={e.key} data-conv-side={e.human ? "human" : "agent"} data-conv-who={e.id}>
      <span className="mt-0.5 shrink-0" data-conv-avatar="">
        {avatar}
      </span>
      <div className={`flex min-w-0 max-w-[88%] flex-col gap-1 ${e.human ? "items-end" : "items-start"}`}>
        <span className={`flex max-w-full flex-wrap items-baseline gap-x-1.5 text-[11px] leading-4 text-sem-text-muted ${e.human ? "justify-end" : ""}`}>
          <span className="font-medium text-sem-text">{e.who}</span>
          {e.add && <span>补充</span>}
          <time className="tabular-nums" dateTime={new Date(e.at).toISOString()}>
            {shortTime(e.at)}
          </time>
        </span>
        <div {...(e.human ? { "data-mine": "" } : {})} className="aioa-msg-bubble flex min-w-0 max-w-full flex-col gap-1.5 px-3 py-2 text-sm leading-relaxed break-words" data-conv-bubble="">
          {e.to.length > 0 && (
            <span className="flex flex-wrap gap-1" data-conv-to="">
              {e.to.map((t) => (
                <Badge key={t.id} variant="outline" className="aioa-mention font-medium text-brand" data-conv-mention={t.id}>
                  @{t.name}
                </Badge>
              ))}
            </span>
          )}
          {e.blocks.map((b, i) =>
            b.t === "md" ? (
              <div key={i} className="min-w-0 max-w-full" data-conv-say="">
                <MessageText text={b.text} names={names} />
              </div>
            ) : (
              <div key={i} className="flex min-w-0 flex-wrap items-start gap-2">
                {b.media.map((x, j) => (
                  <CloudMediaView key={j} x={x} />
                ))}
              </div>
            ),
          )}
          {file && <FileView file={file} />}
        </div>
      </div>
    </li>
  );
}

function Bubble({ e, channel }: { e: ConvEntry; channel: string }) {
  const names = useMentionNames(channel, e.m?.mentions);
  const me = currentUser()?.id;
  const avatar = e.m ? <SenderAvatar m={e.m} mine={Boolean(me && e.m.by === me)} name={e.who} size={AVATAR_PX} /> : <PersonAvatar uid={e.uid ?? e.id} name={e.who} size={AVATAR_PX} />;
  return <BubbleView e={e} avatar={avatar} names={names} />;
}

/** 卡里的对话, 按时间。 */
export function Convo({ list, channel }: { list: readonly ConvEntry[]; channel: string }) {
  if (!list.length) return null;
  return (
    <ol className="flex min-w-0 flex-col gap-2.5" data-card-convo="">
      {list.map((e) => (
        <Bubble key={e.key} e={e} channel={channel} />
      ))}
    </ol>
  );
}
