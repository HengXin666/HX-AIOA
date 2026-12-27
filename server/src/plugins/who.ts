import { agentOfKey } from "../agent-sync";
import { OWNER_ID } from "../constants";
import { HEADER_INTERNAL_USER } from "../accounts/constants";
import type { Core, Principal, ReqCtx } from "../core";

// 同一个请求里 acctOf 与 pluginOfKey 都要按 key 找云 Agent, 只找一次
const seen = new WeakMap<Principal, string | null>();
function keyPlugin(core: Core, who: Principal): string | null {
  if (who.owner || who.member) return null;
  if (!seen.has(who)) seen.set(who, agentOfKey(core, who.key.id)?.agent.plugin ?? null);
  return seen.get(who)!;
}

/** key 属于哪个账号: 主人建的 key 记的是 OWNER_ID 占位 (旧 key 可能没记), 换成主人的真实账号; 其余按 key 上记的账号。 */
const keyAcct = (core: Core, userId: string | undefined): string => (!userId || userId === OWNER_ID ? core.users.ownerId() : userId);

/** 请求落在哪个账号上 (管插件用): 主人与子号是自己; 插件 Agent 的 key 属于建它的账号; 其他 key 没有账号。 */
export function acctOf(core: Core, who: Principal): string | null {
  if (who.owner) return who.user?.id ?? core.users.ownerId();
  if (who.member) return who.member.user.id;
  return keyPlugin(core, who) ? keyAcct(core, who.key.userId) : null;
}

/**
 * 插件数据按哪个账号读写 (#200): 主人与子号是自己; 任何 key (定时巡群的云 Agent, 云 Agent 网关, 外部接入) 用建它的账号的数据。
 * 与 acctOf 不同: 普通 key 不能管插件, 但能按自己的权限读写所属账号的插件数据。
 */
export function dataAcctOf(core: Core, who: Principal): string {
  return acctOf(core, who) ?? (who.owner ? core.users.ownerId() : keyAcct(core, who.key.userId));
}

/** 群 Agent 用的是哪个账号的插件数据: 同 dataAcctOf 对 key 的算法, 只按 key id 查 (专属指令与简报里没有请求身份)。 */
export const keyDataAcct = (core: Core, keyId: string): string => keyAcct(core, core.registry?.key(keyId)?.userId);

/** 这把 key 是哪个插件的 Agent。 */
export const pluginOfKey = (core: Core, who: Principal): string | null => keyPlugin(core, who);

/** 管理员: 主人, 或角色为 admin 的账号 (子号身份进来的 admin 也算)。 */
export const isAdmin = (who: Principal): boolean => who.owner || who.member?.user.role === "admin";

/** 本人账号: 主人或子号自己 (不含任何 key); 账号自己的配置接口用它。 */
export function personOf(core: Core, who: Principal): string | null {
  if (who.owner) return who.user?.id ?? core.users.ownerId();
  return who.member?.user.id ?? null;
}

const EVENTS_READ = "events:read";

/**
 * 部署主人的数据 (网盘, 邮件, 主机) 开给插件动作 (#1912): 写只给主人本人 (转到子号 DO 的请求不算);
 * 读另给主人账号下带 events:read 的 key (含主人颁发的外接令牌), 同 GitHub 关注仓库动作 (#1170) 的先例; 子号与子号的 key 不给。
 */
export function ownerData(c: ReqCtx, write: boolean): boolean {
  const who = c.who;
  if (who.owner) return !c.req.headers.has(HEADER_INTERNAL_USER) && (!who.user || who.user.role === "owner");
  if (write || who.member) return false;
  return dataAcctOf(c.core, who) === c.core.users.ownerId() && who.key.scopes.includes(EVENTS_READ);
}
