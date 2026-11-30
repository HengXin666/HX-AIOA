import { API_V1 } from "./constants";

// 共享与邀请 (#204, 设计见 docs/design/plugin-market-v2.md 第 5 节): 数据始终归所有者, 内核按资源记授权;
// 插件只声明可共享的资源类型 (清单 shares), 查访问权, 用 intent 打开内核共享面板, 不能自己发邀请或通知
export const SHARE_ROLES = ["read", "write"] as const;
export type ShareRole = (typeof SHARE_ROLES)[number];
export const SHARE_OWNER = "owner";
export type ShareAccess = ShareRole | typeof SHARE_OWNER;
export const SHARE_STATES = ["pending", "active"] as const;
export type ShareState = (typeof SHARE_STATES)[number];
export const SHARE_ROLE_LABEL: Record<ShareRole, string> = { read: "只读", write: "可编辑" };

// 清单声明: type 插件内唯一, label 是界面上的名词 (邀请卡写 "邀请你一起编辑 看板 '家务'")
export type ShareDecl = { type: string; label: string; roles: ShareRole[] };
export const SHARES_FIELD = "shares";
export const MAX_SHARE_TYPES = 8;
export const MAX_SHARE_LABEL = 12;
// 资源 id 是插件内的 id, 内核只存不解析
export const MAX_SHARE_RID = 64;

// 限流与防骚扰
export const MAX_SHARE_INVITES_PER_DAY = 20;
export const MAX_SHARE_MEMBERS = 20;
export const MAX_SHARE_INBOX = 50;
export const SHARE_DECLINE_LIMIT = 2;
export const SHARE_DAY_MS = 86_400_000;
export const SHARE_DECLINE_COOLDOWN_MS = 30 * SHARE_DAY_MS;
export const SHARE_INVITE_TTL_MS = 7 * SHARE_DAY_MS;
export const MAX_SHARE_LOG = 1000;
export const CODE_SHARE_LIMIT = "share_limited";

// 一条授权: 主键 (plugin, type, rid, owner, member); expires 只有 pending 有
export type Share = { plugin: string; type: string; rid: string; owner: string; member: string; role: ShareRole; state: ShareState; by: string; at: number; expires?: number };
// 下发给界面的一行: 补上资源标题, 类型名词, 插件名与双方显示名
export type ShareView = Share & { title: string; label: string; pluginName: string; ownerName: string; memberName: string };
// GET /shares: out 我共享出去的 (含待接受), in 共享给我的 (state 区分待接受与已加入)
export type ShareLists = { out: ShareView[]; in: ShareView[] };
export type ShareInvite = { plugin: string; type: string; rid: string; member: string; role: ShareRole };
export type ShareRolePatch = { role: ShareRole };
export type SharePerson = { id: string; name: string; display: string; avatar?: string };
export type ShareResource = { rid: string; title: string };
// GET /shares/sheet/{plugin}/{type}: 内核共享面板要的全部 (我拥有的资源, 每个资源的成员, 可邀请的账号)
export type ShareSheet = { plugin: string; type: string; label: string; roles: ShareRole[]; resources: ShareResource[]; members: ShareView[]; people: SharePerson[] };
export const SHARE_ACTIONS = ["invite", "accept", "decline", "role", "revoke", "leave", "expire", "drop"] as const;
export type ShareAction = (typeof SHARE_ACTIONS)[number];
export type ShareLog = { at: number; action: ShareAction; plugin: string; type: string; rid: string; owner: string; member: string; by: string; role?: ShareRole };
// 内核事件 core.share.changed 的载荷: role 为 null 表示授权没了 (撤销, 退出, 拒绝, 过期, 删号)
export type ShareChange = { plugin: string; type: string; rid: string; owner: string; member: string; role: ShareRole | null };
// 共享变了 (收到邀请, 被接受, 被撤销): 界面重拉 GET /shares
export type ShareSyncFrame = { t: "share_sync" };
export const SHARE_SYNC = "share_sync";
// 命令 intent: 插件按钮点了由客户端打开内核共享面板, 不经插件服务端
export type ShareRun = { share: string };

export const PATH_SHARES = `${API_V1}/shares`;
export const PATH_SHARE_SHEET = `${API_V1}/shares/sheet/{plugin}/{type}`;
export const PATH_SHARE_LOG = `${API_V1}/shares/log`;
export const PATH_SHARE = `${API_V1}/shares/item/{plugin}/{type}/{owner}/{rid}/{member}`;
export const PATH_SHARE_ACCEPT = `${PATH_SHARE}/accept`;
export const PATH_SHARE_DECLINE = `${PATH_SHARE}/decline`;
// 通用 pdata 接口读写所有者那份 (插件声明了 pdata 共享规则时): ?owner=<所有者 uid>
export const QUERY_OWNER = "owner";
// 被邀请人自己的通知群名 (self:<uid>:share)
export const SHARE_NOTICE_ROOM = "share";
export const SHARE_NOTICE_TITLE = "共享邀请";

const SHARE_TYPE_RE = /^[a-z][a-z0-9_-]{0,31}$/;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export const isShareRole = (v: unknown): v is ShareRole => (SHARE_ROLES as readonly unknown[]).includes(v);
export const isShareRid = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= MAX_SHARE_RID && !/[\u0000-\u001f/]/.test(v);
/** write 包含 read; owner 包含一切。 */
export const shareAllows = (have: ShareAccess | null, want: ShareRole): boolean => have === SHARE_OWNER || have === "write" || (have === "read" && want === "read");
export const shareDeclOf = (m: { shares?: ShareDecl[] } | undefined, type: string): ShareDecl | undefined => m?.shares?.find((s) => s.type === type);

/** 清单 shares 的校验; 返回错误文字, 没问题返回 null。只有带服务端代码的插件 (L2a) 第一版能声明。 */
export function sharesError(raw: Record<string, unknown>): string | null {
  const v = raw[SHARES_FIELD];
  if (v === undefined) return null;
  if (raw.server !== true) return "shares 只给带服务端代码的插件 (\"server\": true)";
  if (!Array.isArray(v) || !v.length || v.length > MAX_SHARE_TYPES) return `shares 是 1 到 ${MAX_SHARE_TYPES} 项的数组`;
  const seen = new Set<string>();
  for (const s of v) {
    if (!isObj(s) || typeof s.type !== "string" || !SHARE_TYPE_RE.test(s.type)) return "shares 每项要有 type (小写字母开头的字母数字 _ -)";
    if (seen.has(s.type)) return `shares 的 type ${s.type} 重复`;
    seen.add(s.type);
    if (typeof s.label !== "string" || !s.label.trim() || s.label.length > MAX_SHARE_LABEL) return `shares/${s.type}: label 是 1 到 ${MAX_SHARE_LABEL} 字的名词`;
    const roles = s.roles;
    if (!Array.isArray(roles) || !roles.length || !roles.every(isShareRole) || new Set(roles).size !== roles.length) return `shares/${s.type}: roles 只能是 ${SHARE_ROLES.join(" / ")} 且不重复`;
    if (Object.keys(s).some((k) => !["type", "label", "roles"].includes(k))) return `shares/${s.type}: 只能写 type, label, roles`;
  }
  return null;
}

/** 新版相对旧版多出来的共享能力 (新类型, 或已有类型多了角色): 算提权 (#202 护栏)。 */
export function shareEscalations(prev: ShareDecl[] | undefined, next: ShareDecl[] | undefined): string[] {
  const out: string[] = [];
  const old = new Map((prev ?? []).map((s) => [s.type, s]));
  for (const s of next ?? []) {
    const was = old.get(s.type);
    if (!was) out.push(`新可共享资源 ${s.type} (${s.roles.join("/")})`);
    else {
      const more = s.roles.filter((r) => !was.roles.includes(r));
      if (more.length) out.push(`共享资源 ${s.type} 多了角色 ${more.join(", ")}`);
    }
  }
  return out;
}

/** 邀请卡文案: "A 邀请你一起编辑 分区 '生活' (点子待办)"。 */
export const shareInviteText = (from: string, role: ShareRole, label: string, title: string, plugin: string): string =>
  `${from} 邀请你${role === "write" ? "一起编辑" : "查看"} ${label} "${title}" (${plugin}), 到 我 > 共享 接受或拒绝, 7 天内有效。`;
