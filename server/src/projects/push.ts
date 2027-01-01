import { CTX_SOURCE_TYPE, DM_PROJECT_ID, NOTIFY_ALL_SETTING, SOURCE_TYPE_USER, domainTarget, notifyOf, pushNotifies, type Envelope, type NotifyMode } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { ownerSeesRoom } from "../perm";
import { groupOf } from "../store";
import { AGENT_SOURCE_TYPE } from "../bots";

// 人, Agent 与外接机器人在群里说的话按 notifyOf, 其余 (告警, 数据, 邮件) 按 pushNotifies
const CHAT_SOURCES: ReadonlySet<string> = new Set([SOURCE_TYPE_USER, AGENT_SOURCE_TYPE, CTX_SOURCE_TYPE]);

/** 群成员才收推送与能设提醒: 母号看得到全部群, 但群在项目里时要是项目成员。 */
export function notifyMember(core: Core, grp: string, uid: string): boolean {
  if (uid !== core.users.ownerId()) return !!core.rooms.member(grp, uid);
  if (!ownerSeesRoom(core, grp)) return false;
  const project = core.projects.projectOf(grp);
  return !project || project === DM_PROJECT_ID || !!core.projects.projectRole(project, uid);
}

/** 推送判定 (#259) 只在这里; all 为个人设置 "所有消息都提醒"。 */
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
  if (!CHAT_SOURCES.has(ev.source.type ?? "")) {
    const remind = ev.kind === "event" && ev.data.remind !== undefined;
    return pushNotifies({ channel: grp, priority: ev.priority, remind, ...(domain ? { domain } : {}) }, { all, modes });
  }
  // 只有母号能接入 Agent, 所以 Agent 的消息都算母号自己的
  const agents = new Set(uid === core.users.ownerId() && ev.source.type === AGENT_SOURCE_TYPE ? [ev.source.id] : []);
  const msg = { channel: grp, src: ev.source.id, ...(domain ? { domain } : {}), ...(ev.by ? { by: ev.by } : {}), ...(ev.mentions ? { mentions: ev.mentions } : {}) };
  return notifyOf(msg, { uid, agents }, { all, modes });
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
