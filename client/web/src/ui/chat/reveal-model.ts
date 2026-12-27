// 点引用 / 打开带 seq 的链接时跳到原消息 (#2118, 切点 ui.chat.message.reveal 的 core): 纯函数决定下一步, 自测 reveal.check.ts

/** 现在看的地方: 群流 (topic 不给) 或某个议题。 */
export type Place = { channel: string; topic?: number };
/** 本地这个地方已加载到哪: has 原消息已在本地, more 还能往前翻 */
export type Local = { has: boolean; more: boolean };

/**
 * flash: 已在本地, 滚过去高亮; go: 原消息在别处 (别的群, 某个议题, 或议题里引用的群消息), 换过去再定位;
 * page: 在这里但还没加载, 往前取一页; limit: 已连翻 max 页还没到, 停下给 "继续加载"; gone: 撤回, 删除, 读不到, 或翻到头也没有
 */
export type RevealStep = { kind: "flash" } | { kind: "go"; to: Place } | { kind: "page" } | { kind: "limit" } | { kind: "gone" };

export const samePlace = (a: Place, b: Place): boolean => a.channel === b.channel && a.topic === b.topic;

/** at: 服务端说原消息在哪, null 是取不到; pages: 这次已经往前翻了几页 */
export function revealStep(here: Place, at: Place | null, local: Local, pages: number, max: number): RevealStep {
  if (!at) return { kind: "gone" };
  if (!samePlace(here, at)) return { kind: "go", to: at };
  if (local.has) return { kind: "flash" };
  if (!local.more) return { kind: "gone" };
  return pages >= max ? { kind: "limit" } : { kind: "page" };
}

export const REVEAL_TEXT = {
  loading: "正在往前加载原消息…",
  gone: "原消息已撤回或删除, 或你看不到它所在的群",
  folded: "原消息已加载, 但收起来了, 没能定位",
  failed: "没取到原消息",
  more: "原消息在更早的记录里",
  again: "继续加载",
} as const;
