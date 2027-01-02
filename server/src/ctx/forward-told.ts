import { CTX_TOLD_MAX, contextCompose, contextSections, forwardFacts, toldOf, toldSame, type CtxGrant, type CtxTold, type ForwardFacts, type ForwardNow } from "@hx-aioa/protocol";
import { revText, slotsOf, stampOf } from "../context/service";
import type { Core } from "../core";
import { ownFilesSha } from "../space/service";

// 桥接转发按 (令牌, 上游对话) 只交代一次 (#2350 g1, 切点 agent.mention.forward 的 core): 读这个对话上次被告知的, 算这次只带哪几行事实

type Slot = ReturnType<typeof slotsOf>[number];

/** 这一条 @ 此刻的事实: 在哪个议题, 规章版本 (带各层版本), 作用域文件指纹。 */
async function nowOf(core: Core, room: string, seq: number): Promise<ForwardNow> {
  const id = (await core.store.bySeq(seq))?.topic;
  const stamp = stampOf(core, room);
  const files = ownFilesSha(core, room);
  const layers = slotsOf(core, room).map((s): [string, number] => [s.scope, s.head?.rev ?? 0]);
  return { room, ...(id ? { topic: { id, ...titleOf(core, id) } } : {}), ...(stamp ? { shared: { ...stamp, layers } } : {}), ...(files ? { files } : {}) };
}

const titleOf = (core: Core, id: number): { title?: string } => {
  const title = core.chats.topics.get(id)?.title;
  return title ? { title } : {};
};

/** 各层按给定版本合成的生效版正文; 读不到的层当空。 */
async function composedAt(core: Core, slots: readonly Slot[], revs: ReadonlyMap<string, number>): Promise<string> {
  const texts = await Promise.all(slots.map(async (s) => {
    const rev = revs.get(s.scope) ?? 0;
    const rec = rev > 0 ? (rev === s.head?.rev ? s.head : core.chats.context.get(s.scope, rev)) : null;
    return { level: s.level, rev, text: rec ? await revText(core, rec) : "" };
  }));
  return contextCompose(texts).text;
}

/** 规章版本变了时改了哪几节 (按生效版逐节比正文); 算不出给空, 只写版本变了。 */
async function changedSections(core: Core, room: string, prev: CtxTold["shared"], now: ForwardNow["shared"]): Promise<string[]> {
  if (!prev?.layers || !now || prev.sha === now.sha) return [];
  try {
    const slots = slotsOf(core, room);
    const [a, b] = await Promise.all([composedAt(core, slots, new Map(prev.layers)), composedAt(core, slots, new Map(now.layers ?? []))]);
    const before = new Map(contextSections(a).map((s) => [s.key, s.body]));
    const after = contextSections(b);
    const keys = after.filter((s) => before.get(s.key) !== s.body).map((s) => s.key);
    const gone = [...before.keys()].filter((k) => !after.some((s) => s.key === k));
    return [...keys, ...gone];
  } catch (e) {
    console.warn("规章差量算不出, 只写版本:", e);
    return [];
  }
}

export type Told = ForwardFacts & { next: CtxTold };

/** 这个对话 (key 空是新开的) 这一条要带的议题行与规章 / 文件行, 以及发成功后要记的 told。 */
export async function toldFacts(core: Core, g: CtxGrant, key: string, room: string, seq: number): Promise<Told> {
  const prev = key ? g.told?.[key] : undefined;
  const now = await nowOf(core, room, seq);
  const facts = forwardFacts(prev, now, await changedSections(core, room, prev?.shared, now.shared));
  return { ...facts, next: toldOf(now, prev?.v) };
}

// told 从第 9 版 (#2350) 起记版本: 没记过的老对话最多收过第 8 版, 不随 AGENT_INIT_VERSION 往上漂 (#2403)
const TOLD_UNKNOWN_V = 8;
/** 这个对话收过的初始化说明版本: 记过用记的; 没记过但收过初始化的 (老对话) 当第 8 版, 补一次增量。 */
export const toldVersion = (g: CtxGrant, key: string): number => g.told?.[key]?.v ?? TOLD_UNKNOWN_V;

/** 发成功后记下这个对话被告知了什么; 没变不写库, 超出上限丢最早的。 */
export function markTold(core: Core, gid: string, key: string, next: CtxTold): void {
  const cur = core.ctx.store.grant(gid);
  if (!cur || !key || toldSame(cur.told?.[key], next)) return;
  const { [key]: _old, ...rest } = cur.told ?? {};
  const told = Object.fromEntries([...Object.entries(rest), [key, next]].slice(-CTX_TOLD_MAX));
  core.ctx.store.update({ ...cur, told });
}
