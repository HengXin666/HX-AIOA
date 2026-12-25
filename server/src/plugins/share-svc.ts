import {
  CODE_SHARE_LIMIT,
  MAX_SHARE_INBOX,
  MAX_SHARE_INVITES_PER_DAY,
  MAX_SHARE_MEMBERS,
  SHARE_DAY_MS,
  SHARE_DECLINE_COOLDOWN_MS,
  SHARE_DECLINE_LIMIT,
  SHARE_INVITE_TTL_MS,
  isShareRid,
  isShareRole,
  shareDeclOf,
  type Share,
  type ShareAction,
  type ShareChange,
  type ShareDecl,
  type ShareInvite,
  type ShareRole,
  type ShareSyncFrame,
  type ShareView,
} from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_CONFLICT, CODE_FORBIDDEN, CODE_NOT_FOUND, PRUNE_BATCH } from "../constants";
import type { Core } from "../core";
import { ApiFail } from "../http";
import { toAccount } from "./notify";
import { inviteNotice } from "./share-notice";
import type { ShareKey } from "./share-store";

const HTTP_TOO_MANY = 429;
const limited = (text: string) => new ApiFail(HTTP_TOO_MANY, CODE_SHARE_LIMIT, text);
const bad = (text: string) => new ApiFail(400, CODE_BAD_REQUEST, text);
const notFound = (text = "没有这条共享") => new ApiFail(404, CODE_NOT_FOUND, text);
const forbid = (text: string) => new ApiFail(403, CODE_FORBIDDEN, text);
const SYNC: ShareSyncFrame = { t: "share_sync" };

const nameOf = (core: Core, uid: string) => {
  const u = core.users.get(uid);
  return u ? u.display || u.name : uid;
};

/** 插件声明的这个共享类型; 插件没放行, 没声明, 或这次部署的代码没实现共享都算没有。 */
export function declOf(core: Core, plugin: string, type: string): ShareDecl {
  const d = shareDeclOf(core.kernel.get(plugin)?.manifest, type);
  if (!d || !core.l2a.sharable(plugin)) throw notFound(`插件 ${plugin} 没有可共享的 ${type}`);
  return d;
}

/** 补上标题, 名词, 插件名与双方名字; 资源没了 (插件返回 null) 时标题用 id。 */
export function viewOf(core: Core, s: Share): ShareView {
  const m = core.kernel.get(s.plugin)?.manifest;
  const title = core.l2a.shareTitle(s.plugin, s.owner, s.type, s.rid) ?? s.rid;
  return { ...s, title, label: shareDeclOf(m, s.type)?.label ?? s.type, pluginName: m?.name ?? s.plugin, ownerName: nameOf(core, s.owner), memberName: nameOf(core, s.member) };
}

function record(core: Core, action: ShareAction, s: ShareKey & { role?: ShareRole }, by: string, now: number): void {
  core.shares.log({ at: now, action, plugin: s.plugin, type: s.type, rid: s.rid, owner: s.owner, member: s.member, by, ...(s.role ? { role: s.role } : {}) });
}

/**
 * 授权变了: 两边的界面重拉共享列表; 访问权真的变了 (接受, 改角色, 撤销或退出已接受的) 才发 core.share.changed,
 * 只发给这个插件, 所有者与成员两边各一次。role 为 null 表示授权没了。
 */
function changed(core: Core, s: ShareKey, role: ShareRole | null, access: boolean): void {
  const payload: ShareChange = { plugin: s.plugin, type: s.type, rid: s.rid, owner: s.owner, member: s.member, role };
  if (access) for (const uid of [s.owner, s.member]) core.l2a.publishFor(s.plugin, uid, "core.share.changed", payload);
  for (const uid of [s.owner, s.member]) toAccount(core, uid, SYNC);
}

/** 发邀请: 只有所有者对自己的资源发, 对象是本部署的另一个正常账号; 限流见设计稿 5.6。 */
export async function invite(core: Core, owner: string, inp: Partial<ShareInvite> | undefined, now = Date.now()): Promise<ShareView> {
  const plugin = String(inp?.plugin ?? "");
  const type = String(inp?.type ?? "");
  const decl = declOf(core, plugin, type);
  const rid = inp?.rid;
  const member = String(inp?.member ?? "");
  if (!isShareRid(rid)) throw bad("资源 id 不合法");
  if (!isShareRole(inp?.role) || !decl.roles.includes(inp.role)) throw bad(`${decl.label} 只能共享为 ${decl.roles.join(" / ")}`);
  const u = core.users.get(member);
  if (!u || u.status !== "active") throw bad("只能邀请本部署的正常账号");
  if (member === owner) throw bad("不能邀请自己");
  if (core.l2a.shareTitle(plugin, owner, type, rid) === null) throw notFound(`没有这个${decl.label}`);
  const key = { plugin, type, rid, owner, member };
  if (core.shares.get(key, now)) throw new ApiFail(409, CODE_CONFLICT, "已经邀请过或已在共享中");
  if (core.shares.count("invite", now - SHARE_DAY_MS, { by: owner }) >= MAX_SHARE_INVITES_PER_DAY) throw limited(`每天最多发 ${MAX_SHARE_INVITES_PER_DAY} 条邀请`);
  const live = core.shares.list(now);
  if (live.filter((s) => s.plugin === plugin && s.type === type && s.rid === rid && s.owner === owner).length >= MAX_SHARE_MEMBERS) throw limited(`每个${decl.label}最多 ${MAX_SHARE_MEMBERS} 个成员 (含待接受)`);
  if (live.filter((s) => s.member === member && s.state === "pending").length >= MAX_SHARE_INBOX) throw limited("对方待处理的邀请太多了");
  if (core.shares.count("decline", now - SHARE_DECLINE_COOLDOWN_MS, { owner, member }) >= SHARE_DECLINE_LIMIT) throw limited("对方暂时不接受你的邀请");
  const s: Share = { ...key, role: inp.role, state: "pending", by: owner, at: now, expires: now + SHARE_INVITE_TTL_MS };
  core.shares.put(s);
  record(core, "invite", s, owner, now);
  const view = viewOf(core, s);
  await inviteNotice(core, view).catch((e) => console.error("共享邀请通知失败:", e));
  changed(core, s, null, false);
  return view;
}

function mine(core: Core, k: ShareKey, now: number): Share {
  const s = core.shares.get(k, now);
  if (!s) throw notFound();
  return s;
}

/** 接受: 只有被邀请人, 只对没过期的 pending; 返回这条与他有没有启用这个插件 (没启用的界面提示去启用)。 */
export function accept(core: Core, uid: string, k: ShareKey, now = Date.now()): { share: ShareView; enabled: boolean } {
  const s = mine(core, k, now);
  if (s.member !== uid) throw forbid("只有被邀请的人能接受");
  if (s.state !== "pending") throw new ApiFail(409, CODE_CONFLICT, "已经接受过了");
  const next: Share = { ...s, state: "active", at: now };
  delete next.expires;
  core.shares.put(next);
  record(core, "accept", next, uid, now);
  changed(core, next, next.role, true);
  return { share: viewOf(core, next), enabled: core.kernel.isEnabled(uid, k.plugin) };
}

/** 拒绝: 被邀请人删掉 pending; 同一人被拒 2 次后 30 天内不能再邀请他。 */
export function decline(core: Core, uid: string, k: ShareKey, now = Date.now()): void {
  const s = mine(core, k, now);
  if (s.member !== uid) throw forbid("只有被邀请的人能拒绝");
  if (s.state !== "pending") throw new ApiFail(409, CODE_CONFLICT, "已经接受了, 要退出请用退出");
  core.shares.remove(s);
  record(core, "decline", s, uid, now);
  changed(core, s, null, false);
}

/** 改角色: 只有所有者, 只能改成该类型声明了的角色。 */
export function setRole(core: Core, uid: string, k: ShareKey, role: unknown, now = Date.now()): ShareView {
  const s = mine(core, k, now);
  if (s.owner !== uid) throw forbid("只有所有者能改角色");
  const decl = declOf(core, s.plugin, s.type);
  if (!isShareRole(role) || !decl.roles.includes(role)) throw bad(`${decl.label} 只能共享为 ${decl.roles.join(" / ")}`);
  if (role === s.role) return viewOf(core, s);
  const next: Share = { ...s, role };
  core.shares.put(next);
  record(core, "role", next, uid, now);
  changed(core, next, role, next.state === "active");
  return viewOf(core, next);
}

/** 删一条: 所有者是撤销 (含撤回 pending), 成员是退出 (pending 的等于拒绝)。 */
export function drop(core: Core, uid: string, k: ShareKey, now = Date.now()): ShareAction {
  const s = mine(core, k, now);
  if (s.member === uid && s.state === "pending") {
    decline(core, uid, k, now);
    return "decline";
  }
  if (s.owner !== uid && s.member !== uid) throw forbid("不是这条共享的所有者或成员");
  const action: ShareAction = s.owner === uid ? "revoke" : "leave";
  core.shares.remove(s);
  record(core, action, s, uid, now);
  changed(core, s, null, s.state === "active");
  return action;
}

function dropAll(core: Core, pick: (s: Share) => boolean, by: string, now: number): number {
  const gone = core.shares.removeWhere(pick);
  for (const s of gone) {
    record(core, "drop", s, by, now);
    changed(core, s, null, s.state === "active");
  }
  return gone.length;
}

/** 删号: 他拥有的全部共享与他收到的全部授权。 */
export const dropShareAccount = (core: Core, uid: string, now = Date.now()): number => dropAll(core, (s) => s.owner === uid || s.member === uid, uid, now);
/** 停用并清除 / 插件数据清除: 这个账号在该插件下拥有的与收到的。 */
export const dropSharePlugin = (core: Core, uid: string, plugin: string, now = Date.now()): number => dropAll(core, (s) => s.plugin === plugin && (s.owner === uid || s.member === uid), uid, now);
/** 插件的资源没了 (ctx.dropResource): 唯一的写接口, 只能删。 */
export const dropShareResource = (core: Core, plugin: string, owner: string, type: string, rid: string, now = Date.now()): number => dropAll(core, (s) => s.plugin === plugin && s.owner === owner && s.type === type && s.rid === rid, owner, now);

/** cron: 删掉过期的 pending, 各记一行审计, 通知所有者的界面。 */
export function sweepShares(core: Core, now = Date.now()): number {
  // 每轮最多 PRUNE_BATCH 条, 剩下的下一轮接着过期 (#1470)
  const gone = core.shares.removeWhere((s) => s.state === "pending" && (s.expires ?? 0) <= now, PRUNE_BATCH);
  for (const s of gone) {
    record(core, "expire", s, s.owner, now);
    toAccount(core, s.owner, SYNC);
  }
  return gone.length;
}
