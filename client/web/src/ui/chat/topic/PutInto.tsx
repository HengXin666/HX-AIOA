import { useEffect } from "react";
import { textOf, type Message } from "../../../core/chats";
import { topics, useTopics } from "../../../core/topics";
import { KitLoading, KitOverlay, KitQuiet, KitRow, KitRowGroup, kitToast } from "../../kit";
import { TOPIC_ICON, topicWhen } from "./parts";

/** 放进议题… (#832 §7.2): 列出进行中的议题, 选一个把这条群消息加进它的引用; 原消息留在群流不动。 */
export function PutInto({ channel, m, onClose }: { channel: string; m: Message; onClose: () => void }) {
  useTopics();
  const list = topics.list(channel);
  useEffect(() => void topics.load(channel).catch((e: Error) => kitToast.error(e.message)), [channel]);
  const open = list?.topics.filter((t) => t.status === "open") ?? [];
  const put = (id: number, title: string) =>
    void topics.addRef(channel, id, m.seq).then(
      () => (kitToast.success(`已放进议题 ${title}`), onClose()),
      (e: Error) => kitToast.error(e.message, { retry: () => put(id, title) }),
    );
  return (
    <KitOverlay open onClose={onClose} title="放进议题" description={`"${textOf(m).split("\n")[0]}" 加进议题卡的引用, 原消息留在群里`} size="sm">
      {!list ? (
        <KitLoading rows={3} />
      ) : !open.length ? (
        <KitQuiet icon={<TOPIC_ICON />}>还没有进行中的议题。右键消息 "拉出议题" 开一个。</KitQuiet>
      ) : (
        <KitRowGroup>
          {open.map((t) => (
            <KitRow key={t.id} title={t.title} sub={`${t.count} 条 · ${topicWhen(t.last)}`} lines={1} onOpen={() => put(t.id, t.title)} arrow={false} attrs={{ "data-put-topic": String(t.id) }} />
          ))}
        </KitRowGroup>
      )}
    </KitOverlay>
  );
}
