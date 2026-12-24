import { permsAllowed, type AgentKind, type CtxGrant, type CtxPerm } from "@hx-aioa/protocol";
import { aop } from "./aop/run";
import type { Core } from "./core";
import { ctxSees } from "./ctx/access";
import type { GrantPoints } from "./ctx/grant-points";
import { ownerSees } from "./room-access";

// 切点 perm.check (#1168 第 3 块, 盘点 H10): 看得到群, 外接令牌读得到群, 颁发权限在种类上限里都经这里; 同步, 只在内存里判
type PermIn = GrantPoints["perm.check"]["in"];
type PermOut = GrantPoints["perm.check"]["out"];

/** core: 改前的判定原样搬来; 子号的 room.see 只看成员表 (同改前 GitHub 同步与项目视图里的写法)。 */
export function permCore(core: Core, x: PermIn): PermOut {
  const channel = x.channel ?? "";
  switch (x.action) {
    case "room.see":
      return { allowed: x.owner || x.uid === core.users.ownerId() ? ownerSees(core, channel) : !!core.rooms.member(channel, x.uid) };
    case "ctx.see":
      return { allowed: !!x.scope && ctxSees(core, { uid: x.uid, scope: x.scope }, channel) };
    case "agent.perms":
      return { allowed: !!x.kind && !!x.perms && permsAllowed(x.kind, x.perms) };
  }
}

/** 单调收紧 (deny-wins): 链的结果只有明确 allowed: false 才算数, core 不许的切面放不开。 */
export function permCheck(core: Core, x: PermIn): boolean {
  const base = permCore(core, x);
  const out = aop.runSync(core, "perm.check", x, () => base);
  return base.allowed && out?.allowed !== false;
}

/** uid 看不看得到这个群 (主人按 #200 #487 的可见性, 子号按成员表)。 */
export const seesRoom = (core: Core, uid: string, channel: string): boolean => permCheck(core, { uid, action: "room.see", channel });
// 主人账号 id 取不到 (只挂了部分 Core 的工具与单测) 时为空, 链退回 "任一账号启用"; 判定本身同改前不读账号表
function ownerOf(core: Core): string {
  try {
    return core.users.ownerId();
  } catch {
    return "";
  }
}
/** 主人 (母号) 看不看得到这个群。 */
export const ownerSeesRoom = (core: Core, channel: string): boolean => permCheck(core, { uid: ownerOf(core), owner: true, action: "room.see", channel });
/** 外接令牌 (按颁发账号) 读不读得到这个群。 */
export const ctxCanSee = (core: Core, g: Pick<CtxGrant, "uid" | "scope">, channel: string): boolean => permCheck(core, { uid: g.uid, action: "ctx.see", channel, scope: g.scope });
/** 颁发或改权限时, 要的权限在不在这种 Agent 的上限里。 */
export const kindPermsOk = (core: Core, uid: string, kind: AgentKind, perms: readonly CtxPerm[]): boolean => permCheck(core, { uid, action: "agent.perms", kind, perms });
