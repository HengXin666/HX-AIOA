import type { TopicUnsortedItem } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { unsortedList } from "./points";

// 未归类视图 (#2426 遗留): 人读群议题列表时顺带给本群没挂议题的派活; 只读内存里的令牌表, 不开议题, 不写库

/** 本群没挂议题的派活 (切点 topic.unsorted.list); 没有令牌库 (精简 core) 或一条都没有时不带字段。 */
export function unsortedOf(core: Core, room: string, viewer: string, now = Date.now()): { unsorted?: TopicUnsortedItem[] } {
  const store = core.ctx?.store;
  if (!store) return {};
  try {
    const { items } = unsortedList(core, { room, viewer, now, grants: store.live(now) });
    return items.length ? { unsorted: items } : {};
  } catch (e) {
    console.warn("未归类视图没列出来:", e); // 只是顺带的一组, 出错不挡议题列表
    return {};
  }
}
