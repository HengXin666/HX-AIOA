import type { CloudAccountList, CloudAgent } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { acctLook, avatarCtx, lookShown, warmAvatars } from "./points";

// 网关账号列表补上 face (#2123): 按 acct:<网关>/<账号 id> 经 avatar.resolve 算好, 新版两端只画它; 老字段 (caFaces, 看板娘本机键) 照旧

export async function accountFaces(core: Core, gateway: string, list: CloudAccountList): Promise<CloudAccountList> {
  if (!core.avatars) return list;
  warmAvatars(core, list.accounts.length);
  const ac = await avatarCtx(core);
  return { ...list, accounts: await Promise.all(list.accounts.map(async (a) => ({ ...a, face: (await lookShown(core, acctLook(gateway, a.id), ac))!.shown }))) };
}

export async function agentFaces<T extends { agents: CloudAgent[] }>(core: Core, gateway: string, ws: T): Promise<T> {
  if (!core.avatars) return ws;
  warmAvatars(core, ws.agents.length);
  const ac = await avatarCtx(core);
  return { ...ws, agents: await Promise.all(ws.agents.map(async (a) => (a.accountId ? { ...a, face: (await lookShown(core, acctLook(gateway, a.accountId), ac))!.shown } : a))) };
}
