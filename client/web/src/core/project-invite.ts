// 项目邀请码 (#366, docs/api/projects.md 5.2): POST /projects/{id}/invites 的返回, 码只用于 POST /projects/{id}/join; 与安卓 proto/ProjectInvites.kt 同规则
export const PROJECT_INVITE_PREFIX = "hxp_";
export const PROJECT_ID_PREFIX = "j:";

export type ProjectInvite = { code: string; project: string; expires: number; maxUses: number };

export function inviteOf(raw: unknown): ProjectInvite | null {
  const o = (raw ?? {}) as Record<string, unknown>;
  const { code, project } = o;
  if (typeof code !== "string" || !code.startsWith(PROJECT_INVITE_PREFIX)) return null;
  if (typeof project !== "string" || !project.startsWith(PROJECT_ID_PREFIX)) return null;
  return { code, project, expires: Number(o.expires) || 0, maxUses: Number(o.maxUses) || 0 };
}

/** 发给别人的一段话: 加入要项目 id 加码, 两样都写进去, 对方整段粘贴即可。 */
export const inviteText = (name: string, inv: ProjectInvite): string => `邀请你加入项目 "${name}": ${inv.project} ${inv.code}`;

const CODE_RE = new RegExp(`${PROJECT_INVITE_PREFIX}[A-Za-z0-9_-]+`);
const PROJECT_RE = new RegExp(`${PROJECT_ID_PREFIX}[A-Za-z0-9_-]+`);

/** 从粘贴的文字里取项目 id 与码; 缺一样就是 null。 */
export function parseProjectCode(text: string): { project: string; code: string } | null {
  const code = CODE_RE.exec(text)?.[0];
  const project = PROJECT_RE.exec(text)?.[0];
  return code && project ? { project, code } : null;
}
