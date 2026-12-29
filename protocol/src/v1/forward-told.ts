import type { CtxSharedStamp } from "./shared-context";
import { topicForwardLine } from "./topic";

// 桥接转发按上游对话只交代一次 (#2350 g1): 记下这个对话上次被告知的议题, 规章版本与文件指纹, 下一条只带变了的事实行

// v: 这个对话收过的初始化说明版本 (agent-init / agent-init-delta); layers: 规章各层版本, 版本变了时算改了哪几节
export type CtxTold = { v?: number; topic?: number; shared?: CtxSharedStamp & { layers?: [string, number][] }; files?: string };
export type ForwardNow = { room: string; topic?: { id: number; title?: string }; shared?: CtxSharedStamp & { layers?: [string, number][] }; files?: string };
export type ForwardFacts = { topic: string; shared: string };

// 一个令牌最多记这么多个对话, 旧的先丢 (丢了就下一条带全量)
export const CTX_TOLD_MAX = 64;
// 改了哪几节最多列这么多个, 多的写 "等 N 节"
export const TOLD_SECTIONS_MAX = 3;
export const FORWARD_TOPIC_LEFT = "(这句话在群里, 不在议题里)";

const where = (room: string) => `本群 id ${room} 的`;
const sharedRef = (s: CtxSharedStamp) => `shared=v${s.rev}.${s.sha}`;

/** 改了哪几节: 「a」「b」, 超过上限加 "等 N 节"; 没有为空。 */
export function toldSections(keys: readonly string[]): string {
  if (!keys.length) return "";
  const shown = keys.slice(0, TOLD_SECTIONS_MAX).map((k) => `「${k || "导语"}」`).join("");
  return keys.length > TOLD_SECTIONS_MAX ? `${shown}等 ${keys.length} 节` : shown;
}

/** 规章一行: 第一次给版本, 版本变了给 "vA → vB: 改了..." (算不出改了哪节只写版本), 删空了说一句, 没变为空。 */
export function sharedFact(room: string, prev: CtxSharedStamp | undefined, now: CtxSharedStamp | undefined, changed: readonly string[] = []): string {
  if (prev?.sha === now?.sha) return "";
  if (!now) return `(${where(room)}规章已删空)`;
  if (!prev) return `(${where(room)}规章 v${now.rev}, ${sharedRef(now)})`;
  const what = toldSections(changed);
  return `(${where(room)}规章 v${prev.rev} → v${now.rev}${what ? `: 改了${what}` : ""}, ${sharedRef(now)})`;
}

/** 作用域文件一行: 第一次给指纹, 变了给新旧指纹, 删空了说一句, 没变为空。 */
export function filesFact(room: string, prev: string | undefined, now: string | undefined): string {
  if (prev === now) return "";
  if (!now) return `(${where(room)}作用域文件已删空)`;
  return prev ? `(${where(room)}作用域文件变了, files=${prev} → ${now})` : `(${where(room)}作用域文件 files=${now})`;
}

/** 议题行: 这个对话上次被告知的议题和这次不同才带; 从议题回到群流说一句。 */
export function topicFact(prev: CtxTold | undefined, now: ForwardNow["topic"]): string {
  if (prev && prev.topic === now?.id) return "";
  if (now) return topicForwardLine(now.id, now.title);
  return prev?.topic ? FORWARD_TOPIC_LEFT : "";
}

/** 这一条要带的事实行; prev 为空 (新对话或没记过) 时全量。 */
export function forwardFacts(prev: CtxTold | undefined, now: ForwardNow, changed: readonly string[] = []): ForwardFacts {
  const shared = [sharedFact(now.room, prev?.shared, now.shared, changed), filesFact(now.room, prev?.files, now.files)].filter(Boolean).join("\n");
  return { topic: topicFact(prev, now.topic), shared };
}

/** 发成功后这个对话的 told; v 是它收过的初始化说明版本。 */
export const toldOf = (now: ForwardNow, v: number | undefined): CtxTold => ({ ...(v ? { v } : {}), ...(now.topic ? { topic: now.topic.id } : {}), ...(now.shared ? { shared: now.shared } : {}), ...(now.files ? { files: now.files } : {}) });

/** 两份 told 是否一样 (一样就不写库)。 */
export const toldSame = (a: CtxTold | undefined, b: CtxTold): boolean => !!a && JSON.stringify(a) === JSON.stringify(b);
