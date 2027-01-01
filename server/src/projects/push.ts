import { DM_PROJECT_ID, NOTIFY_ALL_SETTING, alertOf, domainTarget, type Envelope, type NotifyMode } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { ownerSeesRoom } from "../perm";
import { groupOf } from "../store";

/** 群成员才收推送与能设提醒: 母号看得到全部群, 但群在项目里时要是项目成员。 */
export function notifyMember(core: Core, grp: string, uid: string): boolean {
  if (uid !== core.users.ownerId()) return !!core.rooms.member(grp, uid);
  if (!ownerSeesRoom(core, grp)) return false;
  const project = core.projects.projectOf(grp);
  return !project || project === DM_PROJECT_ID || !!core.projects.projectRole(project, uid);
}

/** 推送判定 (#259): 成员与提醒设置在这里取, 判定调协议 alertOf; all 为个人设置 "所有消息都提醒"。 */
export function notifies(core: Core, ev: Envelope, uid: string, all: boolean): boolean {
  const grp = groupOf(ev);
  if (!grp) return true;
  if (!notifyMember(core, grp, uid)) return false;
  const domain = core.projects.placeOf(grp)?.domain;
  const modes: Record<string, NotifyMode> = {};
  for (const target of [grp, ...(domain ? [domainTarget(domain)] : [])]) {
    const mode = core.projects.notifyMode(uid, target);
    if (mode) modes[target] = mode;
  }
  // 判定只在协议 alertOf (#526), 与 Web 同一份
  return alertOf(ev, { channel: grp, uid, owner: uid === core.users.ownerId(), prefs: { all, modes }, ...(domain ? { domain } : {}) });
}

/** 兜底推送只到母号的设备: 按母号的提醒设置判定。 */
export async function ownerNotified(core: Core, ev: Envelope): Promise<boolean> {
  const all = (await core.config.settings())[NOTIFY_ALL_SETTING] === true;
  return whoGets(core, ev, [core.users.ownerId()], all).length > 0;
}

/** 离线推送的收件人筛选 (母号兜底与子号 #532 共用): 按各自的提醒设置。 */
function whoGets(core: Core, ev: Envelope, uids: readonly string[], all: boolean): string[] {
  return uids.filter((uid) => notifies(core, ev, uid, all));
}

/** 子号离线推送 (#532) 的收件人: 有 Web 订阅的子号里, 按各自的提醒设置该推的; 子号的全局一层 (notifyAll) 还没开放, 按关着算。 */
export function memberRecipients(core: Core, ev: Envelope): string[] {
  const grp = groupOf(ev);
  if (!grp) return [];
  return whoGets(core, ev, core.webpush.members(), false);
}
