import { CONNECT_OPTIONS, CONNECT_SCOPE_CHOICE, CTX_PERM_LABEL, CTX_PERM_PRESET_IDS, CTX_PERM_PRESETS, CTX_PERMS, presetApply, type CtxPermPreset, type ConnectPlace, type ConnectScopeKind, type CtxScope, type CtxPerm, type CtxPermsChange, type TokenAgentKind, AGENT_SESSION_STATE_LABEL, ckptPhaseText, cloudQuotaChip, connectTargetStatus, connectTargetsOf, agentAdapterOf, manualDispatchLine, MAPPED_AGENT_STATE_LABEL, MAPPING_LEVEL_LABEL, productName, type ChatWorkspace, type CloudQuotaAccount, type ConnectTarget, type CtxChatBot, type CtxGrantTarget, type MappedAgent, type MappedAgentState, type MappingLevel, type MappingStatus, type WsBind, type WsBindGroup, type WsBindStatus, bindGroups, inGroupAlbum } from "@hx-aioa/protocol";

// 群聊右栏与 "更多" 群信息页 (#412) 的纯逻辑: 地址, 按身份的可见性, 群文件, 旧右栏每一项的新位置; 不碰浏览器, 自测 model.check.ts

export const INFO_SEG = "info";
export const INFO_PAGES = ["members", "profile", "agents", "workspace", "workflows", "settings", "invite", "files", "album", "search", "mail", "context"] as const;
export type InfoPage = (typeof INFO_PAGES)[number];
export const INFO_TITLE: Record<InfoPage, string> = {
  members: "群成员",
  profile: "群资料",
  agents: "群里的 Agent",
  workspace: "代码位置映射",
  workflows: "工作流",
  settings: "群管理",
  invite: "邀请成员",
  files: "文件",
  album: "群相册",
  search: "查找记录",
  mail: "邮件设置",
  context: "共享上下文",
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
/** 返回: 共享上下文回文件页 (入口在规章组, #2127 #2263)。 */
export const infoBack = (channel: string, page: InfoPage | null): string[] => (page === "context" ? [channel, INFO_SEG, "files"] : page ? [channel, INFO_SEG] : [channel]);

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
  // 群有生效的工作区映射 (#612 P5); 还没读到时不写
  mapped?: boolean;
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

/** 群主 (主人算) 与群管理员能改本群的工作区映射, 同服务端 perm.check mapping.set (#612 P5)。 */
export const canEditMapping = (w: InfoWho): boolean => admin(w) && isGroupChat(w);

export type InfoRow = "profile" | "notice" | "members" | "invite" | "search" | "files" | "album" | "agents" | "workspace" | "workflows" | "notify" | "pinned" | "settings" | "mail" | "context";
const ROWS: Record<InfoRow, (w: InfoWho) => boolean> = {
  profile: (w) => !w.dm,
  notice: (w) => !w.dm,
  members: (w) => w.room,
  invite: (w) => (w.room || w.accountOwner) && !w.dm && !w.memo,
  search: () => true,
  files: () => true,
  album: () => true,
  agents: (w) => !w.dm || w.hasAgents,
  // 有映射时群成员都看得到; 没有时只有能建映射的人看得到入口 (设计第 3 节: 没有映射不出 "工作区" 段)
  workspace: (w) => isGroupChat(w) && (Boolean(w.mapped) || canEditMapping(w)),
  // 工作流 (#819): 群里的成员都看得到本群的, 只有创建者改 (服务端判)
  workflows: (w) => isGroupChat(w) && w.signedIn,
  notify: (w) => w.canNotify,
  pinned: () => true,
  settings: (w) => settingItems(w).length > 0,
  mail: (w) => w.mail && w.accountOwner,
  // 共享上下文 (#2127): 入口在群文件页顶部, 群聊都有
  context: (w) => isGroupChat(w),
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
  album: "album",
  agents: "agents",
  workspace: "workspace",
  workflows: "workflows",
  notify: null,
  pinned: null,
  settings: "settings",
  mail: "mail",
  context: "context",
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

export type SettingItem = "digest" | "listening" | "typing" | "feed" | "ctx" | "scopeRead";
const SETTINGS: Record<SettingItem, (w: InfoWho) => boolean> = {
  // 群类型 (日报 / 周报) 按账号存, 同安卓只给主人
  digest: (w) => w.accountOwner && !w.dm && !w.memo,
  listening: (w) => admin(w) && w.room,
  typing: (w) => admin(w) && w.room,
  feed: (w) => w.accountOwner && !w.mail,
  ctx: (w) => chatOwner(w) && !w.dm && !w.memo,
  scopeRead: (w) => chatOwner(w) && !w.dm && !w.memo,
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

/** 已加载的群消息里带附件的 (与安卓同源), 新的在前; 同一文件转发多次只留最新一条; album 为真只要图片, 否则只要非图片 (协议 inGroupAlbum)。 */
function attachmentsOf(items: readonly MsgLike[], album: boolean): GroupFile[] {
  const seen = new Set<string>();
  const out: GroupFile[] = [];
  for (let i = items.length - 1; i >= 0; i--) {
    const m = items[i]!;
    const f = m.kind === "event" && !m.deleted ? (m.data as { file?: FileLike } | undefined)?.file : undefined;
    if (!f || seen.has(f.id) || inGroupAlbum(f) !== album) continue;
    seen.add(f.id);
    out.push({ file: f, seq: m.seq, ts: m.ts, from: m.source.name });
  }
  return out;
}
/** 群文件 (切点 ui.chat.info.files): 图片不算, 图片在群相册 (#691)。 */
export const filesOf = (items: readonly MsgLike[]): GroupFile[] => attachmentsOf(items, false);
/** 群相册 (切点 ui.chat.info.album): 群里发过的图片 (#691)。 */
export const photosOf = (items: readonly MsgLike[]): GroupFile[] => attachmentsOf(items, true);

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
  { item: "读这个群的 Agent (按种类标, 我接入的可结束, 关读取说明)", was: (w) => !w.dm, at: { page: "agents", row: "agents" } },
  { item: "工作区映射 (#612): 在线, 连着的 Agent, 吊销, 重置会话", was: (w) => isGroupChat(w) && Boolean(w.mapped), at: { page: "workspace", row: "workspace" } },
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

// 群信息 "工作区" 段 (#612 P5, 设计第 10 节): 跟 workspace_update 帧重取 (#1169); hxoad 停推 (离线, 老版本没推送) 时没有帧, 页面可见时才这么久慢取一次, 同 hxoad 心跳间隔
export const WORKSPACE_FALLBACK_MS = 60_000;
export const RESET_NOTE = "会新开一个对话并重发初始化提示, 旧对话保留, 之后的需求只发到新对话";
export const REVOKE_NOTE = "它的外接令牌与这个工作区的代码权限一起收回, 之后读不了群, 也调不了 hxoa。不能撤回。";
// 吊销时 hxoad 离线: 卡片换成一行 (同安卓的待收回行), 只有名字与这两句, 可关掉
export const PENDING_LINE = "已吊销 · 代码权限待收回";
export const PENDING_NOTE = "hxoad 在线后自动收回";
export const OFFLINE_RESET = "hxoad 离线, 连上后才能重置会话";
export const UNMAPPED = "未映射";

/** 状态词的颜色, 词与 hxoa 本机面板同 (MAPPED_AGENT_STATE_LABEL)。 */
export const AGENT_STATE_TONE: Record<MappedAgentState, "success" | "warning" | "muted" | "primary"> = { working: "success", waiting: "warning", idle: "muted", ended: "primary" };

/** 继承来源: 群自己的写 "本群覆盖", 其余写 "继承自<层> <名字>"。 */
export function inheritLine(level: MappingLevel, name?: string): string {
  if (level === "room") return "本群覆盖";
  return `继承自${MAPPING_LEVEL_LABEL[level]}${name ? ` ${name}` : ""}`;
}

/** 建映射的人离开时的提示: 映射在哪一层就由哪一层删; 继承来的在本群删不了, 只能本群覆盖。 */
export function ownerGoneNote(level: MappingLevel, name?: string): string {
  const head = "建映射的人已不在这个范围, 映射照用他的 hxoa 接入";
  if (level === "room") return `${head}; 群主或管理员可以删掉或改成自己的`;
  const at = `${MAPPING_LEVEL_LABEL[level]}${name ? ` ${name}` : ""}`;
  return `${head}; 映射在${at}, 要删去${at}的设置里删, 本群可以改成自己的`;
}

/**
 * 状态: 在线时就是这次读到的; 离线时用最后一次在线读到的工作区名与 Agent (stale 是那次的时刻), 一次都没读到就空。
 * groups 按绑定分组 (#700, 协议 bindGroups); 多个绑定时 name 写个数, 段里每个工作区一组。
 */
export type WorkspaceView = { online: boolean; name?: string; agents: readonly MappedAgent[]; groups: readonly WsBindGroup[]; stale?: number };
export function workspaceView(status: MappingStatus, last?: MappingStatus, binds: readonly WsBind[] = []): WorkspaceView {
  const src = status.online ? status : last?.online ? last : undefined;
  const groups = bindGroups(src ?? { ...status, agents: [] }, binds);
  const name = groups.length > 1 ? `${groups.length} 个工作区` : src?.wsName;
  return { online: status.online, ...(name ? { name } : {}), agents: src?.agents ?? [], groups, ...(src && src !== status ? { stale: src.checkedAt } : {}) };
}

/** 分组头: 工作区名 · 接入名 (同映射弹层的行)。 */
export const bindTitle = (b: Pick<WsBindStatus, "name" | "host" | "ws">): string => `${b.name ?? b.ws}${b.host ? ` · ${b.host}` : ""}`;

/** 头部汇总 (#700): 全在线 "在线", 全离线 "离线", 部分离线 "N 个离线" (警示色); 一个在线不盖住别的。 */
export function onlineState(v: Pick<WorkspaceView, "online" | "groups">): { text: string; tone: "success" | "warning" | "muted" } {
  const total = Math.max(v.groups.length, 1);
  const off = !v.online ? total : total > 1 ? v.groups.filter((g) => !g.bind.online).length : 0;
  if (!off) return { text: "在线", tone: "success" };
  return off >= total ? { text: "离线", tone: "muted" } : { text: `${off} 个离线`, tone: "warning" };
}

/** 群信息页 "工作区" 一行的值: 没读到不写, 没映射 "未映射", 有则 工作区名 · 在线 / 离线 (离线时用最后知道的名字)。 */
export function workspaceValue(ws: ChatWorkspace | undefined, last?: MappingStatus): string {
  if (!ws) return "";
  if (!ws.mapping) return UNMAPPED;
  const v = workspaceView(ws.status, last, ws.mapping.binds);
  return `${v.name ?? "工作区"} · ${onlineState(v).text}`;
}

/** 会话状态一格: 已初始化 / 待初始化 / 待补说明, 重置过的带第几轮; 不是经映射接入的没有。 */
export function sessionText(a: Pick<MappedAgent, "session" | "gen">): string | null {
  if (!a.session) return null;
  return `${AGENT_SESSION_STATE_LABEL[a.session]}${a.gen ? ` · 第 ${a.gen} 轮` : ""}`;
}

/** 计划一格, 一种写法: 正在做第几步 / 共几步 ("第 3/5 步"), 做完写 "5/5 步做完"。 */
export function planText(a: Pick<MappedAgent, "planStep" | "planTotal">): string | null {
  const n = a.planTotal ?? 0;
  if (!n) return null;
  const done = Math.min(a.planStep ?? 0, n);
  return done >= n ? `${n}/${n} 步做完` : `第 ${done + 1}/${n} 步`;
}

/** Hark 这类只在自己对话里派活的产品的标注 (主人规则: Hark 处处带这句); 其余 null。 */
export function dispatchLine(a: Pick<MappedAgent, "product" | "name">): string | null {
  if (!agentAdapterOf(a.product).manual) return null;
  return manualDispatchLine(productName("cloud-user", a.product) || a.name);
}

/** 一个状态标签: 在线时是状态词与它的颜色; hxoad 离线时是离线前的状态, 去色 (同安卓 "离线前: 在做")。 */
export function stateLabel(a: Pick<MappedAgent, "state">, stale = false) {
  const word = MAPPED_AGENT_STATE_LABEL[a.state];
  return stale ? { label: `离线前: ${word}`, tone: "muted" as const } : { label: word, tone: AGENT_STATE_TONE[a.state] };
}

// hxoa 检查点的常见阶段写中文; 认不出的原样 (协议 ckptPhaseText, 进度卡同用)
export const phaseText = ckptPhaseText;

/** hxoad 离线时顶部一句: 读到过就说下面是多久前的列表 (since 是 ago 的写法, 如 "3 分钟前")。 */
export function offlineNote(since?: string): string {
  const head = "连不上这台 hxoa (hxoad 没开或工作区没了)";
  if (since === undefined) return `${head}, 连上后显示 Agent`;
  return `${head}, 下面是${since === "刚刚" ? "刚才" : ` ${since}`}的列表; 重置会话要等它在线, 吊销照常可用`;
}

/** 工作区里不是经本群接入的 (没有外接令牌, 如主人本机直连 hxoa): 它们不在 "群里的 Agent" 里, 两处数字差的就是这些。 */
export const outsideCount = (agents: readonly Pick<MappedAgent, "grant">[]): number => agents.filter((a) => !a.grant).length;
export const outsideLine = (n: number): string | null => (n ? `含 ${n} 个本群外接入 (直连 hxoa, 不计在 "群里的 Agent")` : null);

export type WorkspaceAct = "reset" | "revoke";
/**
 * 切点 ui.group.workspace.agent.actions 的 core: 实现 (同服务端 perm.check workspace.agent.revoke / workspace.agent.session):
 * 映射主人或这条授权的颁发人才有动作; 吊销都有, 重置会话只给经映射接入 (有外接令牌) 的。
 */
export function workspaceActs(a: Pick<MappedAgent, "grant">, me: string | undefined, owner: string, mine: ReadonlySet<string>): WorkspaceAct[] {
  if (!me || (me !== owner && !(a.grant && mine.has(a.grant)))) return [];
  return a.grant ? ["reset", "revoke"] : ["revoke"];
}

/** 动作停用的原因: hxoad 离线时重置会话发不出去 (吊销照常, 代码权限在线后补删); 可用返回 null。 */
export const actBlocked = (act: WorkspaceAct, online: boolean): string | null => (act === "reset" && !online ? OFFLINE_RESET : null);

/** 吊销时 hxoad 离线的 Agent: 服务端不再列出, 本机记着 (at 是吊销时刻), 列表下一行 "已吊销 · 代码权限待收回"。 */
export type PendingRevoke = { tok: string; name: string; at: number };
export const addPending = (list: readonly PendingRevoke[], p: PendingRevoke): PendingRevoke[] => [...list.filter((x) => x.tok !== p.tok), p];
/** 吊销之后读到在线: 服务端那次读已补删, 去掉 (同安卓 WorkspacePending)。 */
export const settlePending = (list: readonly PendingRevoke[], status: Pick<MappingStatus, "online" | "checkedAt">): PendingRevoke[] =>
  status.online ? list.filter((p) => p.at > status.checkedAt) : [...list];

export const dropPending = (list: readonly PendingRevoke[], tok: string): PendingRevoke[] => list.filter((p) => p.tok !== tok);

/** 卡片列表与 Agent 数: 吊销了的不算 (离线时旧列表里还有它, 也拿掉), 它只在待收回那一行。 */
export const liveAgents = (view: WorkspaceView, pending: readonly PendingRevoke[]): MappedAgent[] => {
  const gone = new Set(pending.map((p) => p.tok));
  return view.agents.filter((a) => !gone.has(a.tok));
};

// 群资料里 Agent 管理弹层 (#641) 的纯逻辑: 网关 / Agent 候选 (#640 同一套), 行下次行与 "接的账号" 共用的名字表; 归档默认开
export type TargetGateway = { id: string; name: string; agents: readonly { id: string; name: string; accountId?: string; status?: string }[] };
export type TargetNames = Readonly<Record<string, string>>;

/** 自动 (同名匹配): 不绑账号, 发消息时按名字找网关里的同名 Agent。 */
export const TARGET_AUTO = "自动 (同名匹配)";

/** 已接入的网关与工作区折成候选; value 与 #640 的 "接哪个账号" 同形 (网关/Agent)。 */
export const targetOptionsOf = (list: readonly TargetGateway[]): ConnectTarget[] => connectTargetsOf(list);

/** 一次性读到的网关与 Agent 折成一张表, 行下次行与弹层的 "接的账号" 共用。 */
export function targetNamesOf(list: readonly TargetGateway[]): TargetNames {
  const out: Record<string, string> = {};
  for (const o of targetOptionsOf(list)) out[o.value] = `${o.gatewayName} / ${o.label}`;
  return out;
}

export function targetNameOf(target: CtxGrantTarget | undefined, names: TargetNames): string | undefined {
  return target ? names[`${target.gateway}/${target.agentId}`] : undefined;
}

/** 网关或 Agent 已被删 / 读不到时的写法。 */
export const targetFallback = (target: CtxGrantTarget): string => `网关 ${target.gateway} / Agent ${target.agentId}`;

/** 候选账号最紧的一项额度还剩多少 (#640); 取不到, 出错, 没给各写各的, 不编数字。 */
export function targetQuota(accounts: readonly CloudQuotaAccount[], accountId?: string): string {
  // 与云 Agent 插件, 接入窗口同一算法 (协议 cloudQuotaChip, #653); 汇总里没有这个账号按取不到
  return cloudQuotaChip(accountId ? (accounts.find((a) => a.accountId === accountId) ?? null) : null).text;
}

/** 候选的当前值: 绑了账号是 网关/Agent, 没绑是 自动 (同名匹配)。 */
export const targetValueOf = (target: CtxGrantTarget | undefined): string => (target ? `${target.gateway}/${target.agentId}` : TARGET_AUTO);

/** 候选 label: 网关 / Agent, 云端给了状态就带上 (working 工作中, unread 有未读, 其他不写)。 */
export function targetOptionLabel(o: ConnectTarget): string {
  const st = connectTargetStatus(o.status);
  return `${o.gatewayName} / ${o.label}${st ? ` · ${st}` : ""}${o.quota ? ` · ${o.quota}` : ""}`;
}

/** 回复归档默认开, 只有服务端显式给 false 才关。 */
export const archiveOn = (bot: Pick<CtxChatBot, "archive">): boolean => bot.archive !== false;

/** 回复按信息流展示 (#710) 同样默认开, 只有服务端显式给 false 才关。 */
export const feedOn = (bot: Pick<CtxChatBot, "feed">): boolean => bot.feed !== false;

// 开关开态用语义蓝轨道 (#710 评审): HX-UI quiet 皮肤开态是 brand 轨道, ink 主题里 brand 是白, 和关态只差钮的位置; 皮肤规则更具体, 这里要 ! 才盖得住
export const SWITCH_ON = "data-[state=checked]:bg-sem-info!";

// 权限在线编辑 (#882): 可勾的只有这种 Agent 的允许集, 顺序同协议 CTX_PERMS; 服务端再按切点 agent.grant.scope 收窄, 拒收原因原样显示
export type PermChoice = { value: CtxPerm; label: string };
export const PERMS_EMPTY = "至少勾一项权限";
export const PERMS_OUT = "有这种 Agent 不能拿的权限";
export const PERMS_SAVED = "权限已更新, 它下一次请求起按新权限";
export const PERMS_LOG_EMPTY = "还没改过权限";
// 允许集与接入窗口同一张表 (协议 CONNECT_OPTIONS 的权限项), 不在端里另算
export const permChoicesOf = (kind: TokenAgentKind): PermChoice[] => {
  const opt = CONNECT_OPTIONS[kind].find((o) => o.id === "perms");
  return CTX_PERMS.filter((p) => opt?.choices.some((c) => c.value === p)).map((p) => ({ value: p, label: CTX_PERM_LABEL[p] }));
};
export const permsOrder = (perms: readonly CtxPerm[]): CtxPerm[] => CTX_PERMS.filter((p) => perms.includes(p));
export const samePermSet = (a: readonly CtxPerm[], b: readonly CtxPerm[]): boolean => a.length === b.length && a.every((p) => b.includes(p));
/** 本机校验: 空的与越出允许集的不发请求。 */
export function permsError(kind: TokenAgentKind, perms: readonly CtxPerm[]): string | null {
  if (!perms.length) return PERMS_EMPTY;
  const ok = permChoicesOf(kind).map((c) => c.value);
  return perms.every((p) => ok.includes(p)) ? null : PERMS_OUT;
}
// 权限组预设 (#1488): 一键套用改的是草稿, 套完还能勾选微调; 套用只并不减, 按这种 Agent 的允许集收窄
export type PermsDraft = { perms: CtxPerm[]; root: boolean };
export type PresetChoice = { id: CtxPermPreset; label: string; line: string };
export const PERM_PRESET_CHOICES: PresetChoice[] = CTX_PERM_PRESET_IDS.map((id) => ({ id, label: CTX_PERM_PRESETS[id].label, line: CTX_PERM_PRESETS[id].line }));
export const PERMS_ROOT_NOTE = "root: 全给, 以后新增的权限也自动包含; 改任意一项即退出 root, 已勾的保留";
export function presetDraft(kind: TokenAgentKind, d: PermsDraft, preset: CtxPermPreset): PermsDraft {
  return { perms: presetApply(d.perms, preset, permChoicesOf(kind).map((c) => c.value)), root: preset === "root" };
}
/** 勾选微调: 动了任意一项就退出 root, 已勾的照旧。 */
export const tweakDraft = (perms: CtxPerm[]): PermsDraft => ({ perms, root: false });
/** 存的请求体: root 开着只发 root; 从 root 退出时连同微调后的权限一起发。 */
export function permsPatch(d: PermsDraft, wasRoot: boolean): { root?: boolean; perms?: CtxPerm[] } {
  if (d.root) return { root: true };
  return wasRoot ? { root: false, perms: permsOrder(d.perms) } : { perms: permsOrder(d.perms) };
}
export const permsText = (perms: readonly CtxPerm[]): string => (perms.length ? permsOrder(perms).map((p) => CTX_PERM_LABEL[p]).join(", ") : "无");
// 变更记录一行: 谁 (认不出写 uid), 何时, 改前, 改后; 新的在前
export type PermsLogRow = { key: string; who: string; at: number; from: string; to: string };
export const permsLogRows = (log: readonly CtxPermsChange[], names: Readonly<Record<string, string>>): PermsLogRow[] =>
  log
    .map((c, i) => ({ key: `${c.at}-${i}`, who: names[c.by] ?? c.by, at: c.at, from: permsText(c.from), to: permsText(c.to) }))
    .reverse();

// 在线改范围 (#1212): 只列这个群所在的层级 (同接入窗口 connectPlaceOf), 本工作区画警告; 令牌不换
export type ScopePick = Exclude<ConnectScopeKind, "topic">;
const SCOPE_PICKS: readonly ScopePick[] = ["room", "domain", "project", "workspace"];
export const SCOPE_SAVED = "范围已更新, 令牌不换, 它下一次请求起按新范围";
export const scopeChoicesOf = (place: ConnectPlace): { value: ScopePick; label: string }[] => SCOPE_PICKS.filter((k) => k === "room" || !!place[k]).map((k) => ({ value: k, label: CONNECT_SCOPE_CHOICE[k] }));
export const scopePickOf = (s: CtxScope): ScopePick => s.kind;
