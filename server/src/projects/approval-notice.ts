import type { Project } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { currentNoticeEv, emitNotice } from "../notice/emit";
import { APPROVAL_TITLE, ROLE_ADMIN } from "./constants";

const SOURCE = { id: "system:project-approval", name: APPROVAL_TITLE, icon: "stamp" };

export type ApprovalOutcome = "approved" | "rejected" | "withdrawn";
const OUTCOME_TEXT: Record<ApprovalOutcome, string> = { approved: "已通过", rejected: "已驳回", withdrawn: "发起人已撤回" };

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

/** 项目进入待审批: 要审批人拍板 (need_me), 经 notice.emit 进每个审批人的收件箱并响, 记成发起人发的, 归铃铛协作道 (#270, #1743)。 */
export async function approvalRequested(core: Core, p: Project): Promise<void> {
  const ws = core.projects.workspace(p.workspace)?.name ?? p.workspace;
  const text = `${nameOf(core, p.createdBy)} 申请在工作区「${ws}」新建项目「${p.name}」, 到工作区设置里审批`;
  for (const uid of approvers(core, p)) {
    await emitNotice(core, { uid, via: SOURCE, kind: SOURCE.id, level: "need_me", key: p.id, title: p.name, text, by: p.createdBy });
  }
}

/** 审批有了结果: 已发出的那条原地改成结果并闭环, 两端据此移出铃铛; 静默, 不再响。 */
export async function approvalSettled(core: Core, p: Project, outcome: ApprovalOutcome): Promise<void> {
  for (const uid of approvers(core, p)) {
    const ev = await currentNoticeEv(core, { kind: SOURCE.id, uid, key: p.id });
    if (!ev || ev.resolved || ev.kind !== "event") continue;
    const text = ev.data.summary ?? ev.data.title;
    await emitNotice(core, { uid, via: SOURCE, kind: SOURCE.id, level: "need_me", key: p.id, title: `${p.name} (${OUTCOME_TEXT[outcome]})`, text, resolved: true, ...(ev.by ? { by: ev.by } : {}) });
  }
}
