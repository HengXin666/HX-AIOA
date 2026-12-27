// 点引用 / 打开带 seq 的地址时跳到原消息 (#2118 #2126, 切点 ui.chat.message.reveal 的 core): 纯函数决定下一步;
// Web ui/chat/reveal.ts 与安卓 ChatGroups.jumpTo (proto/MsgReveal.kt) 照它执行, 共用样例 protocol/fixtures/msg-reveal/cases.json

export const MSG_REVEAL_POINT = "ui.chat.message.reveal";
/** 一次跳转最多连着往前取几页, 到了停下给 "继续加载"。 */
export const REVEAL_MAX_PAGES = 10;
/** 往前取一次至少几条 (服务端默认页大小)。 */
export const REVEAL_PAGE = 100;
/** 一次取到目标后再多带几条, 原消息不贴着页顶。 */
export const REVEAL_MARGIN = 20;
/** 服务端一次最多给几条: 群流同 HISTORY_MAX_LIMIT, 议题同 TOPIC_PAGE_MAX。 */
export const REVEAL_CAP_ROOM = 500;
export const REVEAL_CAP_TOPIC = 200;

/** 现在看的地方: 群流 (topic 不给) 或某个议题。 */
export type RevealPlace = { channel: string; topic?: number };
/** 本地这个地方已加载到哪: has 原消息已在本地, more 还能往前翻, oldest 已向服务端翻到的最早 seq, cleared 群的清空点。 */
export type RevealLocal = { has: boolean; more: boolean; oldest?: number; cleared?: number };

/**
 * flash: 已在本地, 滚过去高亮; go: 原消息在别处 (别的群, 某个议题, 或议题里引用的群消息), 换过去再定位;
 * page: 在这里但还没加载, 从最早一条往前取 limit 条 (线程连续, 不留缺口); limit: 已连取 REVEAL_MAX_PAGES 页还没到, 停下给 "继续加载";
 * gone: 取不到, why 是 cleared (在清空的记录里) 或 gone (撤回, 删除, 读不到, 或翻到头也没有)。
 */
export type RevealStep =
  | { kind: "flash" }
  | { kind: "go"; to: RevealPlace }
  | { kind: "page"; limit: number }
  | { kind: "limit" }
  | { kind: "gone"; why: "gone" | "cleared" };

export const samePlace = (a: RevealPlace, b: RevealPlace): boolean => a.channel === b.channel && a.topic === b.topic;

/** 往前取多少条能一次到目标: seq 全局递增, 差值是这里条数的上界; 不少于一页, 不超过服务端上限。 */
export function revealLimit(oldest: number | undefined, target: number, cap: number): number {
  if (oldest === undefined) return REVEAL_PAGE;
  return Math.min(cap, Math.max(REVEAL_PAGE, oldest - target + REVEAL_MARGIN));
}

/** at: 服务端说原消息在哪 (GET /events/seq), null 是取不到; pages: 这次已经往前取了几页。 */
export function revealStep(here: RevealPlace, at: RevealPlace | null, local: RevealLocal, target: number, pages: number): RevealStep {
  const gone = (): RevealStep => ({ kind: "gone", why: local.cleared !== undefined && target <= local.cleared ? "cleared" : "gone" });
  if (!at) return gone();
  if (!samePlace(here, at)) return { kind: "go", to: at };
  if (local.has) return { kind: "flash" };
  if (!local.more) return gone();
  if (pages >= REVEAL_MAX_PAGES) return { kind: "limit" };
  return { kind: "page", limit: revealLimit(local.oldest, target, here.topic === undefined ? REVEAL_CAP_ROOM : REVEAL_CAP_TOPIC) };
}

/**
 * 同 id 换新 seq 的别名链 (#2230): 卡落定, 回执并卡, 议题卡改状态都换新 seq, 只带旧 seq 的入口按它换到当前 seq;
 * 最多走 REVEAL_MAX_PAGES 步, 成环也停下。
 */
export function seqNow(moved: ReadonlyMap<number, number>, seq: number): number {
  let at = seq;
  for (let i = 0; i < REVEAL_MAX_PAGES; i++) {
    const next = moved.get(at);
    if (next === undefined || next === at) return at;
    at = next;
  }
  return at;
}

/** 两端同一套文案。 */
export const REVEAL_TEXT = {
  loading: "正在往前加载原消息…",
  gone: "原消息已撤回或删除, 或你看不到它所在的群",
  cleared: "原消息在已清空的聊天记录里, 无法查看",
  folded: "原消息已加载, 但收起来了, 没能定位",
  failed: "没取到原消息",
  more: "原消息在更早的记录里",
  again: "继续加载",
} as const;
