import { PATH_CHAT_THREAD, POINT_THREAD_FOLD, THREAD_KIND_LABEL, THREAD_MODE_LABEL, threadFold, threadReplies, type ThreadRead } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { useEffect, useMemo, useState } from "react";
import { api, fill } from "../../../core/auth";
import { textOf, type Message } from "../../../core/chats";
import { faces } from "../../../core/faces";
import { KitError, KitLoading, KitOverlay, KitRow, KitRowGroup } from "../../kit";
import { CHAT_COLUMN } from "../../chat-view/model";
import { entryText } from "./TopicThreads";
import { topicWhen } from "./parts";

// 切点 ui.topic.thread.fold (#2595, 协议 threadFold): 议题流里一条线程只留一行 "t7 新回复 · 打开线程", 点开是这条线程的弹层;
// 时间线点开时读一次 (同协作分段展开), 群里的回复 (接着线程回的回合卡) 从已加载的消息里挑, 不多读。安卓 TopicPages foldThreads 同名实现

export type ThreadFoldAt = Map<number, { thread: string; text: string }[]>;

/** 议题流收线程: shown 是照常单画的消息, folds 按 "前面有几条单画的消息" 分组, 折叠行画在那条之前; 键等于 shown.length 的画在最后。 */
export function useThreadFold(msgs: readonly Message[]): { shown: Message[]; folds: ThreadFoldAt } {
  return useMemo(() => {
    const shown: Message[] = [];
    const folds: ThreadFoldAt = new Map();
    for (const r of threadFold(msgs)) {
      if ("msg" in r) shown.push(r.msg);
      else folds.set(shown.length, [...(folds.get(shown.length) ?? []), r.fold]);
    }
    return { shown, folds };
  }, [msgs]);
}

/** 议题流里的折叠行: 居中小字, 整行可点。 */
export function ThreadFoldLine({ text, thread, onOpen }: { text: string; thread: string; onOpen: (thread: string) => void }) {
  return (
    <div className={`${CHAT_COLUMN} flex justify-center py-1`} data-point={POINT_THREAD_FOLD} data-thread-fold={thread}>
      <Button size="sm" variant="ghost" className="h-auto rounded-full bg-muted px-2.5 py-0.5 text-xs text-primary" onClick={() => onOpen(thread)}>
        {text}
      </Button>
    </div>
  );
}

/** 折叠行点开的线程弹层: 类型化时间线, 下面接群里的回复。 */
export function ThreadFoldDialog({ channel, thread, msgs, onClose }: { channel: string; thread: string; msgs: readonly Message[]; onClose: () => void }) {
  const [r, setR] = useState<ThreadRead | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = () => {
    setErr(null);
    api<ThreadRead>(fill(PATH_CHAT_THREAD, channel, thread)).then(setR, (e: Error) => setErr(e.message));
  };
  useEffect(load, [channel, thread]);
  const replies = threadReplies(msgs, thread);
  const v = r?.thread;
  const nameOf = (from: string) => (v && from === v.from ? v.fromName : v && from === v.to ? v.toName : from);
  return (
    <KitOverlay open onClose={onClose} title={v ? `${v.fromName} → ${v.toName}` : thread} description={v ? `${THREAD_MODE_LABEL[v.mode]} · 线程 ${thread}` : undefined} size="md" testId="thread-fold-dialog">
      {err ? (
        <KitError title="线程没取到" reason={err} onRetry={load} />
      ) : !r ? (
        <KitLoading rows={3} />
      ) : (
        <KitRowGroup empty={false}>
          {r.entries.map((e) => (
            <KitRow key={e.seq} size="sm" title={`#${e.seq} ${THREAD_KIND_LABEL[e.kind]} · ${nameOf(e.from)}`} sub={`${entryText(e)} · ${topicWhen(e.at)}`} lines={3} arrow={false} attrs={{ "data-thread-entry": `${thread}#${e.seq}` }} />
          ))}
          {replies.map((m) => (
            <KitRow key={`r${m.seq}`} size="sm" title={`回复 · ${faces.name(m)}`} sub={`${textOf(m)} · ${topicWhen(m.ts)}`} lines={3} arrow={false} attrs={{ "data-thread-reply": String(m.seq) }} />
          ))}
        </KitRowGroup>
      )}
    </KitOverlay>
  );
}
