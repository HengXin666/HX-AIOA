import { AGENT_SOURCE_TYPE, CTX_MENTION_PREFIX, CTX_SOURCE_TYPE, IDLE_SOURCE, SOURCE_TYPE_USER, type Envelope, type SourceRef } from "@hx-aioa/protocol";
import type { Core } from "./core";

// 机器人发的消息怎么认, 接力多深, 能不能隐式 @ (#330): 外接机器人 (hxc_), 定时巡群的云 Agent与交互 Agent (hxk_) 只在这里判断
export { AGENT_SOURCE_TYPE };
const BOT_SOURCE_TYPES: readonly string[] = [CTX_SOURCE_TYPE, AGENT_SOURCE_TYPE];

export type BotKind = typeof CTX_SOURCE_TYPE | typeof AGENT_SOURCE_TYPE;
export type BotIdentity = { kind: BotKind; id: string };

export const isBotSource = (src: Pick<SourceRef, "type"> | undefined): boolean => !!src?.type && BOT_SOURCE_TYPES.includes(src.type);

/** 机器人身份: 外接机器人是 ctx:<令牌 id>, Agent 是它的来源 id; 不是机器人返回 null。 */
export function botIdentity(ev: Pick<Envelope, "source">): BotIdentity | null {
  return isBotSource(ev.source) ? { kind: ev.source.type as BotKind, id: ev.source.id } : null;
}

/** 接力深度: 人与其他来源算 0; 机器人取消息上记的, 老消息没有记为 1。 */
export const hopOf = (ev: Pick<Envelope, "source" | "hop"> | null | undefined): number => (ev && isBotSource(ev.source) ? (ev.hop ?? 1) : 0);

/** 机器人发的下一条的深度: 各个原因 (触发, 引用, 处理掉的消息) 里最深的 + 1。 */
export const hopAfter = (...causes: (Pick<Envelope, "source" | "hop"> | null | undefined)[]): number => Math.max(0, ...causes.map(hopOf)) + 1;

/** 引用回复自动补的 @ 是否算数: 人引用即 @; 机器人只靠显式 @ 交接。 */
export const implicitMentionsAllowed = (author: Pick<SourceRef, "type">): boolean => !isBotSource(author);

/** 发消息的账号: 人发的带 by; 老的主人设备没有 uid 时算主人; 外接机器人代表它的颁发者; 调度提醒是主人账号下的系统对账, 不带 by 但凭主人权限点名调度方 (#2053); Agent 与插件不是账号。 */
export function senderUid(core: Core, ev: Envelope): string | undefined {
  if (ev.by) return ev.by;
  if (ev.source.id === IDLE_SOURCE.id) return core.users.ownerId();
  const bot = botIdentity(ev);
  if (bot?.kind === CTX_SOURCE_TYPE && bot.id.startsWith(CTX_MENTION_PREFIX)) return core.ctx.store.grant(bot.id.slice(CTX_MENTION_PREFIX.length))?.uid;
  return ev.source.type === SOURCE_TYPE_USER ? core.users.ownerId() : undefined;
}
