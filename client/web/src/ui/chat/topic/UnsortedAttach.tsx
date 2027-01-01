import { TOPIC_UNSORTED_ATTACH, type TopicUnsortedItem } from "@hx-aioa/protocol";
import { Plus } from "lucide-react";
import { useState } from "react";
import { topics, useTopics } from "../../../core/topics";
import { KitNameDialog, KitOverlay, KitQuiet, KitRow, KitRowGroup, kitToast } from "../../kit";
import { TOPIC_ICON, topicWhen } from "./parts";

/** 挂到议题… (#2594, 切点 topic.unsorted.attach): 未归类一行选本群进行中的议题, 或先新建一个再挂; 挂上后那条派活从未归类消失, 下一次 @ 在议题里接活。同安卓 UnsortedAttachSheet。 */
export function UnsortedAttach({ channel, item, onClose }: { channel: string; item: TopicUnsortedItem; onClose: () => void }) {
  useTopics();
  const [naming, setNaming] = useState(false);
  const open = topics.list(channel)?.topics.filter((t) => t.status === "open") ?? [];
  const put = (id: number, title: string) =>
    void topics.attachUnsorted(channel, item.gid, id).then(
      () => (kitToast.success(`${item.name} 已挂到议题 ${title}`), onClose()),
      (e: Error) => kitToast.error(e.message, { retry: () => put(id, title) }),
    );
  // 新建走已有开议题接口 (闸门与切点不绕), 开好再挂
  const create = async (title: string) => {
    const t = await topics.create(channel, { title, goal: title });
    put(t.id, t.title);
  };
  return (
    <>
      <KitOverlay open={!naming} onClose={onClose} title={TOPIC_UNSORTED_ATTACH} description={`把 ${item.name} 收进议题, 之后 @ 它就在议题里接活`} size="sm">
        <KitRowGroup>
          <KitRow title="新议题…" media={<Plus />} icon lines={1} onOpen={() => setNaming(true)} arrow={false} attrs={{ "data-attach-new": "" }} />
          {open.map((t) => (
            <KitRow key={t.id} title={t.title} sub={`${t.count} 条 · ${topicWhen(t.last)}`} lines={1} onOpen={() => put(t.id, t.title)} arrow={false} attrs={{ "data-attach-topic": String(t.id) }} />
          ))}
        </KitRowGroup>
        {!open.length && <KitQuiet icon={<TOPIC_ICON />}>还没有进行中的议题, 点 新议题… 开一个。</KitQuiet>}
      </KitOverlay>
      <KitNameDialog open={naming} onClose={() => setNaming(false)} title="新议题" description={`开好后把 ${item.name} 挂进去`} placeholder="这件事叫什么" confirm="开议题并挂上" onSubmit={create} />
    </>
  );
}
