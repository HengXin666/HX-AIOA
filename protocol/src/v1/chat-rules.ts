import { SOURCE_TYPE_USER } from "../index";
import { AGENT_SOURCE_TYPE } from "./agent-kinds";
import { UNREAD_COUNT_MAX } from "./chat";
import { MENTION_ALL } from "./chat-ext";
import type { Priority } from "./constants";
import { CTX_SOURCE_TYPE } from "./ctx";
import { notifyOf, pushNotifies, type NotifyMode, type NotifyPrefs } from "./projects";
import type { RoomRole } from "./room";

// 群聊规则 (#525 #526, 规则全集 docs/design/chat-rules.md): 服务端与两端只调这里, 向量 protocol/test-vectors/chat/*.json

// 未读 (规则 1 2 3): 一条消息只看这三样; gone 是撤回或删除的墓碑
export type SeenItem = { seq: number; mine: boolean; gone?: boolean };
// 服务端按已读位置 after 数的: 本地最早一条之前还有 n 条未读
export type UnreadGap = { after: number; n: number };
// first: 第一条未读的 seq (分隔线画在它前面), 只在它已经取到本地时有; loaded: 本地有已读位置那条或更早的, 或没有更早的了; exact: count 是准数, 否则只是下限
export type UnreadState = { count: number; first?: number; loaded: boolean; exact: boolean };

export const seenOf = (m: { seq: number; by?: string; deleted?: unknown }, me: string | undefined): SeenItem => ({
  seq: m.seq,
  mine: Boolean(me && m.by === me),
  gone: m.deleted !== undefined,
});

/** 别人发的, 没撤回也没删除, seq 大于已读位置。 */
export const isUnread = (m: SeenItem, after: number): boolean => m.seq > after && !m.mine && !m.gone;

/** read: 已读 seq; more: 服务端还有更早的页; gap: 服务端报的页前未读, 只认按同一个已读位置数的。 */
export function unreadState(items: readonly SeenItem[], read: number, more: boolean, gap?: UnreadGap): UnreadState {
  const fresh = items.filter((m) => isUnread(m, read));
  const loaded = !more || (items[0]?.seq ?? Number.MAX_SAFE_INTEGER) <= read;
  if (loaded) return { count: fresh.length, loaded, exact: true, ...(fresh[0] ? { first: fresh[0].seq } : {}) };
  const known = gap?.after === read ? gap.n : undefined;
  return { count: fresh.length + (known ?? 0), loaded, exact: known !== undefined && known < UNREAD_COUNT_MAX };
}

/** 往上翻时 "n 条新消息": 离开底部时看到的最新 seq 之后别人发的, 撤回的不算。 */
export function newSince(items: readonly SeenItem[], seen: number): number {
  return items.reduce((n, m) => n + Number(isUnread(m, seen)), 0);
}

// 上屏即读, 这么久内的多次前进合并成一次上报
export const READ_FLUSH_MS = 1_000;

/** 上屏的消息推进已读位置: 只往前走。 */
export function readAfterView(read: number, onScreen: readonly number[]): number {
  return onScreen.reduce((a, s) => Math.max(a, s), read);
}

// 打开群停在哪: 深链接定位的那条, 第一条未读 (画分隔线), 未读开头不在本地 (右上 "n 条未读" 往前取), 或底部
export type OpenTarget = { at: "focus"; seq: number } | { at: "unread"; seq: number } | { at: "fetch"; count: number; exact: boolean } | { at: "bottom" };

export function openTarget(st: UnreadState, focus?: number): OpenTarget {
  if (focus !== undefined) return { at: "focus", seq: focus };
  if (!st.count) return { at: "bottom" };
  if (st.first !== undefined) return { at: "unread", seq: st.first };
  return { at: "fetch", count: st.count, exact: st.exact };
}

// 角标 (规则 6): 免打扰的群也数未读, 画成灰色, 不计入总数
export type BadgeMsg = { seq: number; by?: string; deleted?: unknown; mentions?: readonly string[] };
export type Badge = { unread: number; exact: boolean; mention: boolean; alerts: number; muted: boolean };
export type BadgeCtx<M> = { read: number; me: string | undefined; mode: NotifyMode; alert: (m: M) => boolean; more?: boolean; gap?: UnreadGap };

export const mentionsUser = (mentions: readonly string[] | undefined, uid: string | undefined): boolean => (mentions ?? []).some((x) => x === MENTION_ALL || (uid !== undefined && x === uid));

export function badgeOf<M extends BadgeMsg>(msgs: readonly M[], c: BadgeCtx<M>): Badge {
  const fresh = msgs.filter((m) => isUnread(seenOf(m, c.me), c.read));
  const st = unreadState(msgs.map((m) => seenOf(m, c.me)), c.read, c.more ?? false, c.gap);
  return { unread: st.count, exact: st.exact, mention: fresh.some((m) => mentionsUser(m.mentions, c.me)), alerts: fresh.filter((m) => c.alert(m)).length, muted: c.mode === "mute" };
}

/** 总数 (侧栏, 标签页标题, 安卓底栏): 只加没免打扰的。 */
export function badgeTotal(badges: Iterable<Pick<Badge, "unread" | "muted">>): number {
  let n = 0;
  for (const b of badges) if (!b.muted) n += b.unread;
  return n;
}

// 提醒 (规则 5 6): 人, Agent 与外接机器人的发言按 notifyOf, 其余来源 (告警, 数据, 邮件) 按 pushNotifies
export type AlertMsg = { kind: string; source: { id: string; type?: string }; priority?: Priority; by?: string; mentions?: readonly string[]; data?: unknown };
// owner: 收件人是主账号 (只有主账号能接入 Agent, Agent 的发言算它自己的)
export type AlertCtx = { channel: string; domain?: string; uid: string; owner: boolean; prefs: NotifyPrefs };

const isChatSource = (type: string | undefined): boolean => type === SOURCE_TYPE_USER || type === AGENT_SOURCE_TYPE || type === CTX_SOURCE_TYPE;
const remindOf = (m: AlertMsg): boolean => m.kind === "event" && typeof m.data === "object" && m.data !== null && (m.data as { remind?: unknown }).remind !== undefined;

/** 这条消息要不要提醒这个人 (响铃, 横幅, 兜底推送同一个判定); 是不是群成员由调用方先判。 */
export function alertOf(m: AlertMsg, c: AlertCtx): boolean {
  const at = { channel: c.channel, ...(c.domain ? { domain: c.domain } : {}) };
  if (!isChatSource(m.source.type)) return pushNotifies({ ...at, priority: m.priority, remind: remindOf(m) }, c.prefs);
  const agents = new Set(c.owner && m.source.type === AGENT_SOURCE_TYPE ? [m.source.id] : []);
  return notifyOf({ ...at, src: m.source.id, ...(m.by ? { by: m.by } : {}), ...(m.mentions ? { mentions: m.mentions } : {}) }, { uid: c.uid, agents }, c.prefs);
}

// 撤回与消息操作 (规则 4): 真人撤回自己的限 2 分钟; 群管理员, 主账号与 Agent 自己的不限时, 服务端再校验
export const RECALL_WINDOW_MS = 2 * 60_000;
export const withinRecall = (ts: number, now: number): boolean => now - ts <= RECALL_WINDOW_MS;

// 删除: 群管理员从所有人的记录里删 (server); 其他人只从本机藏起来 (local)
export type DeleteKind = "server" | "local";
// role: 我在这个群的身份, 没加入或私聊为空; accountOwner: 主账号, 服务端把它当所有群的管理员
export type MsgPermsInput = { seq: number; ts: number; mine: boolean; hasFile: boolean; role?: RoomRole; accountOwner: boolean; now: number };
export type MsgPerms = { favorite: boolean; drive: boolean; recall: boolean; delete: DeleteKind };

export const isGroupAdmin = (role: RoomRole | undefined, accountOwner: boolean): boolean => accountOwner || role === "owner" || role === "admin";

export function canRecall(p: Pick<MsgPermsInput, "seq" | "ts" | "mine" | "role" | "accountOwner" | "now">): boolean {
  return p.seq > 0 && (isGroupAdmin(p.role, p.accountOwner) || (p.mine && withinRecall(p.ts, p.now)));
}

export const deleteKind = (role: RoomRole | undefined, accountOwner: boolean): DeleteKind => (isGroupAdmin(role, accountOwner) ? "server" : "local");

// 收藏按账号存, 人人都能收藏; 多选底栏与单条菜单同一个口径
export const canFavorite = (): boolean => true;

export function msgPerms(p: MsgPermsInput): MsgPerms {
  return { favorite: canFavorite(), drive: p.hasFile, recall: canRecall(p), delete: deleteKind(p.role, p.accountOwner) };
}

// @ (提醒的输入): "@小明" 不能算进 "@小明的助手", 后面得是空白或结尾
export function hasTag(text: string, tag: string): boolean {
  for (let i = text.indexOf(tag); i >= 0; i = text.indexOf(tag, i + 1)) {
    const after = text[i + tag.length];
    if (after === undefined || /\s/.test(after)) return true;
  }
  return false;
}

/** 发出去的 mentions: picked 是 "@名字" → 目标 id, 只带正文里还留着的, 去重。 */
export function sentMentions(text: string, picked: ReadonlyMap<string, string>): string[] {
  return [...new Set([...picked].filter(([tag]) => hasTag(text, tag)).map(([, id]) => id))];
}

// 发送: 这么久没收到 sent 就标失败; 重试沿用原 cid, 服务端按 cid 去重 (server/src/cid.ts), 不会多出一条
export const SEND_TIMEOUT_MS = 10_000;
export const sendExpired = (sentAt: number, now: number): boolean => sentAt > 0 && now - sentAt >= SEND_TIMEOUT_MS;
export const retryCid = (cid: string): string => cid;

// 分组: 同一发送者这么久内连发只在第一条画头像与名字
export const GROUP_GAP_MS = 5 * 60_000;
// 时间分隔行: 相邻两条隔这么久以上或跨天
export const DIVIDER_GAP_MS = 5 * 60_000;
const DAY_MS = 86_400_000;
const MIN_MS = 60_000;

// 一条消息参与分组需要的: 发送者, 时间; broken 为真时 (撤回墓碑等) 下一条一定重新起头; card 为真 (回合卡, 自成一张) 时它与下一条都起头
export type RunKey = { sender: string; ts: number; broken?: boolean; card?: boolean };

/** 这一条要不要画头像与名字: 第一条, 换了发送者, 前一条是墓碑, 隔了 5 分钟以上, 或前后有回合卡。 */
export function startsRun(prev: RunKey | undefined, cur: RunKey): boolean {
  return !prev || Boolean(prev.broken || prev.card || cur.card) || prev.sender !== cur.sender || cur.ts - prev.ts > GROUP_GAP_MS;
}

/** 这一条前面要不要时间分隔行; tzMin 是看的人所在时区比 UTC 快几分钟 (东八区 480)。 */
export function dividerBefore(prevTs: number | undefined, ts: number, tzMin: number): boolean {
  if (prevTs === undefined) return true;
  const day = (t: number) => Math.floor((t + tzMin * MIN_MS) / DAY_MS);
  return ts - prevTs > DIVIDER_GAP_MS || day(ts) !== day(prevTs);
}

// 会话列表行 (规则 7): [有人@我] + 发送人: 内容, 有草稿时换成 [草稿] + 草稿
export const TXT_ROW_AT = "[有人@我]";
export const TXT_ROW_DRAFT = "[草稿]";
export type RowPreview = { at: boolean; draft: boolean; text: string };

/** group: 群聊写发送人, 单聊与来源群只写内容; mention 为有未读的 @ 我或 @全体。 */
export function rowPreview(p: { mention: boolean; draft?: string; sender?: string; text: string; group: boolean }): RowPreview {
  const draft = !!p.draft?.trim();
  const text = draft ? p.draft!.trim() : p.group && p.sender ? `${p.sender}: ${p.text}` : p.text;
  return { at: p.mention, draft, text };
}
