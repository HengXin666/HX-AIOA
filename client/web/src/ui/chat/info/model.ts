// 群聊右栏与 "更多" 群信息页 (#412) 的纯逻辑: 地址, 按身份的可见性, 群文件, 旧右栏每一项的新位置; 不碰浏览器, 自测 model.check.ts

export const INFO_SEG = "info";
export const INFO_PAGES = ["members", "profile", "agents", "ext", "settings", "invite", "files", "search", "mail"] as const;
export type InfoPage = (typeof INFO_PAGES)[number];
export const INFO_TITLE: Record<InfoPage, string> = {
  members: "群成员",
  profile: "群资料",
  agents: "云 Agent",
  ext: "读这个群的 Agent",
  settings: "群管理",
  invite: "邀请成员",
  files: "群文件",
  search: "查找记录",
  mail: "邮件设置",
};
export const INFO_ROOT_TITLE = "群信息";
export const INFO_DM_TITLE = "聊天信息";
export const MORE_LABEL = "更多";
const DM_SETTINGS_TITLE = "聊天管理";
// 右栏里群文件只列最近几个, 其余在子页
export const RAIL_FILES = 4;
// 右栏成员先列这么多, 再 "加载更多"
export const RAIL_MEMBERS = 12;
const NOTICE_MAX = 80;

const isPage = (s: string | undefined): s is InfoPage => (INFO_PAGES as readonly string[]).includes(s ?? "");

/** 消息栏路径 (#/chat/<群>/info[/<子页>]) → 是不是群信息页, 哪个子页; 认不得的子页回到群信息页本身。 */
export function parseInfo(path: readonly string[]): { channel: string; page: InfoPage | null } | null {
  const [channel, seg, sub] = path;
  if (!channel || seg !== INFO_SEG) return null;
  return { channel, page: isPage(sub) ? sub : null };
}

/** 群信息页与子页的路径段 (给 nav("chat", ...) 用)。 */
export const infoPath = (channel: string, page?: InfoPage | null): string[] => (page ? [channel, INFO_SEG, page] : [channel, INFO_SEG]);
/** 返回: 子页回群信息页, 群信息页回会话。 */
export const infoBack = (channel: string, page: InfoPage | null): string[] => (page ? [channel, INFO_SEG] : [channel]);

export type ChatRole = "owner" | "admin" | "member";
/** 看这一页的人: 主人 (母号), 在本群的身份, 会话形态。 */
export type InfoWho = {
  accountOwner: boolean;
  role?: ChatRole;
  dm: boolean;
  room: boolean;
  mail: boolean;
  memo: boolean;
  canNotify: boolean;
  hasAgents: boolean;
  signedIn: boolean;
};

const admin = (w: InfoWho) => w.accountOwner || w.role === "owner" || w.role === "admin";
const chatOwner = (w: InfoWho) => w.accountOwner || w.role === "owner";

export const canEditProfile = (w: InfoWho): boolean => admin(w) && !w.dm;
/** 群 (含只有自己的群, 它没有 members), 不含单聊, 备忘, 邮件群 (#567)。 */
export const isGroupChat = (w: InfoWho): boolean => !w.dm && !w.memo && !w.mail;
/** 群头像: 群主 / 管理员能换, 只有自己的群也能 (#567, 同安卓 isGroupOwner)。 */
export const canEditFace = (w: InfoWho): boolean => canEditProfile(w) && !w.memo;
/** 群主 (母号) 在这里接入与管理云 Agent; 其余人只看在听的。 */
export const canManageAgents = (w: InfoWho): boolean => w.accountOwner && !w.dm && !w.mail;

export type InfoRow = "profile" | "notice" | "members" | "invite" | "search" | "files" | "agents" | "ext" | "notify" | "pinned" | "settings" | "mail";
const ROWS: Record<InfoRow, (w: InfoWho) => boolean> = {
  profile: (w) => !w.dm,
  notice: (w) => !w.dm,
  members: (w) => w.room,
  invite: (w) => (w.room || w.accountOwner) && !w.dm && !w.memo,
  search: () => true,
  files: () => true,
  agents: (w) => canManageAgents(w) || w.hasAgents,
  ext: (w) => !w.dm,
  notify: (w) => w.canNotify,
  pinned: () => true,
  settings: (w) => settingItems(w).length > 0,
  mail: (w) => w.mail && w.accountOwner,
};
/** 群信息页的行 (按身份); 提醒与置顶就地改 (同微信 "消息免打扰" "置顶聊天"), 其余点开对应子页。 */
export const infoRows = (w: InfoWho): InfoRow[] => (Object.keys(ROWS) as InfoRow[]).filter((r) => ROWS[r](w));
export const ROW_PAGE: Record<InfoRow, InfoPage | null> = {
  profile: "profile",
  notice: "profile",
  members: "members",
  invite: "invite",
  search: "search",
  files: "files",
  agents: "agents",
  ext: "ext",
  notify: null,
  pinned: null,
  settings: "settings",
  mail: "mail",
};
/** 子页能不能打开: 有一行通向它才行 (直接打开别人看不到的子页时回群信息页)。 */
export const pageAllowed = (w: InfoWho, page: InfoPage): boolean => infoRows(w).some((r) => ROW_PAGE[r] === page);

/** 成员行菜单 (对照安卓 ChatProfile 群主 / 管理员对成员): 群主设 / 取消管理员, 身份比对方高才能移出; 对自己没有。 */
export type MemberAct = "admin" | "unadmin" | "kick";
const RANK: Record<ChatRole, number> = { member: 0, admin: 1, owner: 2 };
export function memberActs(me: Pick<InfoWho, "accountOwner" | "role" | "dm">, target: { role: ChatRole; self: boolean }): MemberAct[] {
  if (me.dm || target.self || target.role === "owner") return [];
  const mine = me.accountOwner ? "owner" : me.role;
  if (!mine) return [];
  const out: MemberAct[] = [];
  if (mine === "owner") out.push(target.role === "admin" ? "unadmin" : "admin");
  if (RANK[mine] > RANK[target.role]) out.push("kick");
  return out;
}

export type SettingItem = "digest" | "listening" | "typing" | "feed" | "ctx";
const SETTINGS: Record<SettingItem, (w: InfoWho) => boolean> = {
  // 群类型 (日报 / 周报) 按账号存, 同安卓只给主人
  digest: (w) => w.accountOwner && !w.dm && !w.memo,
  listening: (w) => admin(w) && w.room,
  typing: (w) => admin(w) && w.room,
  feed: (w) => w.accountOwner && !w.mail,
  ctx: (w) => chatOwner(w) && !w.dm && !w.memo,
};
/** 群管理子页的标题: 单聊里没有 "群"。 */
export const settingsTitle = (w: Pick<InfoWho, "dm">): string => (w.dm ? DM_SETTINGS_TITLE : INFO_TITLE.settings);

/** 群管理子页 (对标飞书 "群管理": 只有群主与管理员看得到, 改了对所有成员生效) 里的项, 与旧右栏同权限。 */
export function settingItems(w: InfoWho): SettingItem[] {
  return (Object.keys(SETTINGS) as SettingItem[]).filter((s) => SETTINGS[s](w));
}

export type DangerItem = "clear" | "delete" | "leave";
/** 群信息页底部的危险操作: 主人清空与删群, 其余成员退群。 */
export function dangerItems(w: InfoWho): DangerItem[] {
  if (w.accountOwner) return w.memo || w.mail ? ["clear"] : ["clear", "delete"];
  return w.signedIn && w.room && !w.dm ? ["leave"] : [];
}

export type RailSlot = "peer" | "head" | "members" | "notice" | "files";
const RAIL: Record<RailSlot, (w: InfoWho) => boolean> = {
  peer: (w) => w.dm,
  head: (w) => !w.dm,
  members: (w) => w.room,
  notice: (w) => !w.dm,
  files: () => true,
};
/** 右栏插槽 (从上到下): 只放成员用得到的群信息, 不放设置; 以后加内容在这里登记一条。 */
export const railSlots = (w: InfoWho): RailSlot[] => (Object.keys(RAIL) as RailSlot[]).filter((s) => RAIL[s](w));

/** 群公告摘要: 合成一行, 按字形截断。 */
export function noticeSummary(text: string | undefined, max = NOTICE_MAX): string {
  const one = (text ?? "").replace(/\s+/g, " ").trim();
  const chars = [...one];
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : one;
}

type FileLike = { id: string; name: string; size: number; mime: string };
type MsgLike = { seq: number; ts: number; kind: string; deleted?: unknown; source: { name: string }; data?: unknown };
export type GroupFile<F extends FileLike = FileLike> = { file: F; seq: number; ts: number; from: string };

/** 群文件 = 已加载的群消息里带附件的 (与安卓群文件同源), 新的在前; 同一文件转发多次只留最新一条。 */
export function filesOf(items: readonly MsgLike[]): GroupFile[] {
  const seen = new Set<string>();
  const out: GroupFile[] = [];
  for (let i = items.length - 1; i >= 0; i--) {
    const m = items[i]!;
    const f = m.kind === "event" && !m.deleted ? (m.data as { file?: FileLike } | undefined)?.file : undefined;
    if (!f || seen.has(f.id)) continue;
    seen.add(f.id);
    out.push({ file: f, seq: m.seq, ts: m.ts, from: m.source.name });
  }
  return out;
}

export type Place = { page: InfoPage | "root" | "rail"; row?: InfoRow; setting?: SettingItem; danger?: DangerItem; slot?: RailSlot };
/** 旧右栏的每一项 (与旧代码同一套可见条件) 与它的新位置; 自测核对每一项对同样的人仍能找到。 */
export const LEGACY: { item: string; was: (w: InfoWho) => boolean; at: Place }[] = [
  { item: "头部: 群头像, 群名, 群号, 位置, 免打扰", was: () => true, at: { page: "root" } },
  { item: "成员横排与全部", was: (w) => w.room, at: { page: "rail", slot: "members" } },
  { item: "成员完整列表 (在线时间, 私聊)", was: (w) => w.room, at: { page: "members", row: "members" } },
  { item: "群公告 (只读)", was: (w) => !w.dm && !admin(w), at: { page: "rail", slot: "notice" } },
  { item: "群名编辑", was: (w) => admin(w) && !w.dm, at: { page: "profile", row: "profile" } },
  { item: "群公告编辑", was: (w) => admin(w) && !w.dm, at: { page: "profile", row: "notice" } },
  { item: "云 Agent 接入与管理", was: (w) => canManageAgents(w), at: { page: "agents", row: "agents" } },
  { item: "云 Agent 在听列表", was: (w) => !canManageAgents(w) && w.hasAgents, at: { page: "agents", row: "agents" } },
  { item: "读这个群的 Agent (按种类标, 我接入的可结束, 关读取说明)", was: (w) => !w.dm, at: { page: "ext", row: "ext" } },
  { item: "置顶", was: () => true, at: { page: "root", row: "pinned" } },
  { item: "提醒", was: (w) => w.canNotify, at: { page: "root", row: "notify" } },
  { item: "显示 \"正在监听\"", was: (w) => admin(w) && w.room, at: { page: "settings", row: "settings", setting: "listening" } },
  { item: "显示 \"正在输入\"", was: (w) => admin(w) && w.room, at: { page: "settings", row: "settings", setting: "typing" } },
  { item: "信息流展示", was: (w) => w.accountOwner && !w.mail, at: { page: "settings", row: "settings", setting: "feed" } },
  { item: "允许本地 Agent 读取", was: (w) => chatOwner(w) && !w.dm && !w.memo, at: { page: "settings", row: "settings", setting: "ctx" } },
  { item: "邀请链接与新账号加入工作区", was: (w) => (w.room || w.accountOwner) && !w.dm && !w.memo, at: { page: "invite", row: "invite" } },
  { item: "邮件显示偏好与自动转发规则", was: (w) => w.mail && w.accountOwner, at: { page: "mail", row: "mail" } },
  { item: "清空聊天记录", was: (w) => w.accountOwner, at: { page: "root", danger: "clear" } },
  { item: "删除群", was: (w) => w.accountOwner && !w.memo && !w.mail, at: { page: "root", danger: "delete" } },
  { item: "退出群", was: (w) => !w.accountOwner && w.signedIn && w.room && !w.dm, at: { page: "root", danger: "leave" } },
  { item: "单聊的联系人", was: (w) => w.dm, at: { page: "rail", slot: "peer" } },
];

/** 一项新位置对这个人看不看得到。 */
export function placeVisible(w: InfoWho, at: Place): boolean {
  if (at.slot && !railSlots(w).includes(at.slot)) return false;
  if (at.row && !infoRows(w).includes(at.row)) return false;
  if (at.page !== "root" && at.page !== "rail" && !pageAllowed(w, at.page)) return false;
  if (at.setting && !settingItems(w).includes(at.setting)) return false;
  if (at.danger && !dangerItems(w).includes(at.danger)) return false;
  return true;
}
