import { badgeOf, badgeTotal, type Badge, type ChatMeta, type Envelope, type NotifyMode } from "@hx-aioa/protocol";

// 会话角标的唯一算法 (#527, 规则 6): chats.badge 调它, 列表, 侧栏, 项目树, 总览, 收件箱, 标签页标题都读 chats.badge, 别处不另数
type Message = Exclude<Envelope, { kind: "metric" }>;
/** 提醒判定 (notify-model 的 NotifyView 满足它)。 */
export type BadgeRule = { modeOf(channel: string): NotifyMode; alerts(channel: string, m: Message): boolean };
/** 条数另有来源时 (翻页 gap, 服务端基线) 的条数与准不准; n < 0 表示有新消息但数不出条数; mention: 服务端基线报的未读里有 @ 我 (#529), 与本地判的取或。 */
export type BadgeCount = { n: number; exact: boolean; mention?: boolean };
export type { Badge };

export const NONE: Badge = { unread: 0, exact: true, mention: false, alerts: 0, muted: false };

/** @ 我, 提醒数, 免打扰按协议 badgeOf 数本地有的消息; count 给了就用它的条数 (数不出时写下限 1)。 */
export function badgeFor(c: ChatMeta, msgs: readonly Message[], rule: BadgeRule, me: string | undefined, count?: BadgeCount): Badge {
  const b = badgeOf(msgs, { read: c.read ?? 0, me, mode: rule.modeOf(c.channel), alert: (m) => rule.alerts(c.channel, m) });
  if (!count) return b;
  const mention = b.mention || Boolean(count.mention);
  return count.n < 0 ? { ...b, unread: Math.max(1, b.unread), exact: false, mention } : { ...b, unread: count.n, exact: count.exact, mention };
}

/** 进总数的部分 (项目树, 侧栏, 总览, 标签页标题): 免打扰的灰色数字与它的提醒都不计。 */
export const totalOf = (b: Badge): { unread: number; alerts: number } => ({ unread: badgeTotal([b]), alerts: b.muted ? 0 : b.alerts });

/** 角标文字: 超过 cap 写 cap+, 不准时写下限 n+。 */
export const badgeText = (b: Pick<Badge, "unread" | "exact">, cap: number): string => (b.unread > cap ? `${cap}+` : b.exact ? String(b.unread) : `${b.unread}+`);
