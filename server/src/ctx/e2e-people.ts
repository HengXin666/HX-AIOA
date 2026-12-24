// 测试群里的一次性账号 (#1295): 造测试成员与测试员登录, 群删时账号一起删; 只认 e2e 表里记着的账号
import { E2E_MEMBERS_MAX, type CtxE2eMembersAdded, type CtxE2eSession, type TokenPair, type UserPublic } from "@hx-aioa/protocol";
import { syncChats } from "../api-rooms";
import { memberBrief } from "../api-members";
import { randomSecret } from "../auth";
import type { Accounts } from "../accounts/service";
import { hashPassword } from "../accounts/crypto";
import { CODE_RATE_LIMITED } from "../constants";
import type { Core } from "../core";
import { ApiFail } from "../http";
import { bad } from "./read";

const VIEWER = "viewer";
const VIEWER_DISPLAY = "线上测试员";
const PASS_PREFIX = "e2e_";

/** 账号目录的这几步由 Hub 接上 (Core 没有账号目录)。 */
export type E2ePeople = { create: (name: string, display: string) => Promise<UserPublic>; issue: (u: UserPublic) => Promise<TokenPair>; drop: (uid: string) => Promise<void> };

export function e2ePeople(acct: () => Accounts): E2ePeople {
  return {
    create: async (name, display) => acct().dir.createUser(name, display, "member", "active", await hashPassword(randomSecret(PASS_PREFIX))),
    issue: (u) => acct().issue(u),
    drop: async (uid) => {
      const a = acct();
      const u = a.dir.user(uid);
      if (!u) return;
      await a.revokeAll(u);
      a.dir.deleteUser(uid);
      a.onDelete?.(uid);
      await a.onForget?.(uid)?.catch((e) => console.error("清测试账号数据失败:", e));
    },
  };
}

const people = (core: Core): E2ePeople => {
  const p = core.e2e?.people;
  if (!p) throw new ApiFail(404, "not_found", "这个服务端没接测试账号");
  return p;
};

const pad = (n: number) => String(n).padStart(2, "0");

/** 造 count 个测试成员进群, 进群时间按顺序; 一群最多 E2E_MEMBERS_MAX 个。 */
export async function addE2eMembers(core: Core, channel: string, count: unknown, names: unknown): Promise<CtxE2eMembersAdded> {
  if (typeof count !== "number" || !Number.isInteger(count) || count < 1) throw bad("count 须是正整数");
  const list = Array.isArray(names) ? names.filter((n): n is string => typeof n === "string" && !!n.trim()) : [];
  const e2e = core.e2e!;
  const had = e2e.users(channel).length;
  if (had + count > E2E_MEMBERS_MAX) throw new ApiFail(429, CODE_RATE_LIMITED, `每个测试群最多 ${E2E_MEMBERS_MAX} 个测试账号, 已有 ${had} 个`);
  const p = people(core);
  const now = Date.now();
  const out: CtxE2eMembersAdded["members"] = [];
  for (let i = 0; i < count; i++) {
    const n = had + i + 1;
    const u = await p.create(`${channel}-${pad(n)}`, list[i]?.trim().slice(0, 40) || `测试成员 ${pad(n)}`);
    e2e.addUser(channel, u.id);
    core.rooms.add(channel, u.id, "member", now + i);
    out.push({ id: u.id, name: u.name, display: u.display || u.name });
  }
  core.chats.patchChat(channel, {});
  syncChats(core, channel, { put: out.map((m) => memberBrief(core, channel, m.id)).filter((m) => !!m) });
  return { members: out, total: core.rooms.count(channel) };
}

/** 测试员登录: 群管理员身份的一次性账号, 已有就再签一对令牌。 */
export async function e2eSession(core: Core, channel: string): Promise<CtxE2eSession> {
  const e2e = core.e2e!;
  const p = people(core);
  const name = `${channel}-${VIEWER}`;
  let u = core.users.find(name);
  if (!u || !e2e.users(channel).includes(u.id)) {
    if (e2e.users(channel).length >= E2E_MEMBERS_MAX) throw new ApiFail(429, CODE_RATE_LIMITED, `每个测试群最多 ${E2E_MEMBERS_MAX} 个测试账号`);
    u = await p.create(name, VIEWER_DISPLAY);
    e2e.addUser(channel, u.id);
    core.rooms.add(channel, u.id, "admin");
    core.chats.patchChat(channel, {});
    const m = memberBrief(core, channel, u.id);
    syncChats(core, channel, m ? { put: [m] } : undefined);
  }
  const t = await p.issue(u);
  return { user: { id: u.id, name: u.name, display: u.display || u.name }, access: t.access, refresh: t.refresh };
}

/** 删群时把测试账号一起删, 返回还剩几个 (应是 0)。 */
export async function dropE2eUsers(core: Core, channel: string): Promise<number> {
  const e2e = core.e2e;
  const p = e2e?.people;
  if (!e2e || !p) return 0;
  for (const uid of e2e.users(channel)) {
    await p.drop(uid);
    e2e.removeUser(channel, uid);
  }
  return e2e.users(channel).length;
}
