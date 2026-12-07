import { selfChannel, type EventInput, type Project, type RouteInfo } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { APPROVAL_ROOM, APPROVAL_TITLE, ROLE_ADMIN } from "./constants";

const SOURCE = { id: "system:project-approval", name: APPROVAL_TITLE, icon: "list-checks" };
// 要审批人拍板, 响一下; 子号只走长连, 厂商推送与 Web Push 只发到母号的设备
const ROUTE: RouteInfo = { action: "push", channels: ["ws", "mipush", "wxpusher", "webpush"], reason: APPROVAL_TITLE };
const QUIET: RouteInfo = { action: "silent", channels: ["ws"], reason: APPROVAL_TITLE };

export type ApprovalOutcome = "approved" | "rejected" | "withdrawn";
const OUTCOME_TEXT: Record<ApprovalOutcome, string> = { approved: "已通过", rejected: "已驳回", withdrawn: "发起人已撤回" };

const keyPrefix = (project: string) => `${project}:`;
const nameOf = (core: Core, uid: string) => {
  const u = core.users.get(uid);
  return u ? u.display || u.name : uid;
};

/** 审批人: 本工作区管理员; 工作区没有管理员时给系统管理员。发起人自己不算。 */
export function approvers(core: Core, p: Project): string[] {
  const admins = core.projects
    .workspaceMembers(p.workspace)
    .filter((m) => m.role === ROLE_ADMIN)
    .map((m) => m.member);
  const list = admins.length ? admins : [core.users.ownerId()];
  return list.filter((uid) => uid !== p.createdBy);
}

function noticeChannel(core: Core, uid: string): string {
  const channel = selfChannel(uid, APPROVAL_ROOM);
  if (!core.chats.chat(channel)) core.chats.patchChat(channel, { title: APPROVAL_TITLE });
  if (uid !== core.users.ownerId() && !core.rooms.member(channel, uid)) core.rooms.add(channel, uid, "member");
  return channel;
}

/** 项目进入待审批: 每个审批人自己的通知群收到一张 need_me 卡, 记成发起人发的, 归铃铛协作道 (#270)。 */
export async function approvalRequested(core: Core, p: Project): Promise<void> {
  const ws = core.projects.workspace(p.workspace)?.name ?? p.workspace;
  for (const uid of approvers(core, p)) {
    const input: EventInput = {
      kind: "event",
      channel: noticeChannel(core, uid),
      priority: "need_me",
      dedupeKey: `${keyPrefix(p.id)}${uid}`,
      data: { title: `${APPROVAL_TITLE}: ${p.name}`, summary: `${nameOf(core, p.createdBy)} 申请在工作区「${ws}」新建项目「${p.name}」, 到工作区设置里审批`, severity: "normal" },
    };
    const via = uid === core.users.ownerId() ? ROUTE : { ...ROUTE, channels: ["ws" as const] };
    await core.pipeline.fromInput(input, { source: SOURCE, sourceInfo: null, by: p.createdBy }, via);
  }
}

/** 审批有了结果: 已发出的卡原地改成结果并闭环, 两端据此移出铃铛; 静默, 不再响。 */
export async function approvalSettled(core: Core, p: Project, outcome: ApprovalOutcome): Promise<void> {
  for (const ev of core.store.byDedupePrefix(`${SOURCE.id}|${keyPrefix(p.id)}`)) {
    if (ev.deleted || ev.resolved || ev.kind !== "event" || !ev.dedupeKey) continue;
    const input: EventInput = {
      kind: "event",
      channel: ev.channel,
      priority: ev.priority,
      dedupeKey: ev.dedupeKey,
      resolved: true,
      ts: ev.ts,
      data: { ...ev.data, title: `${APPROVAL_TITLE}: ${p.name} (${OUTCOME_TEXT[outcome]})`, status: "resolved" },
    };
    await core.pipeline.fromInput(input, { source: SOURCE, sourceInfo: null, ...(ev.by ? { by: ev.by } : {}) }, QUIET);
  }
}
