import { POINT_FILES_WRITE_ALLOW, type FilesWriteAllowIn, type FilesWriteAllowOut } from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import { contextWriteAllow } from "../context/points";
import type { Core } from "../core";

// 作用域文件的切点 (#2263, 类型登记在 context/points.ts 的 ContextPoints): 谁能写哪层的哪个路径由这里的 core: 定, 插件在同名切点上包切面 (收紧 skill 只许主人, 放开外接令牌写 skill 等)

export const ERR_FILES_OWNER_ONLY = "项目, 域与工作区层的文件只有主账号能写";
export const ERR_FILES_NOT_MEMBER = "不在这个群里, 不能写本群的文件";
export const ERR_FILES_CTX_KIND = "外接令牌在群层只能写 memory/ 与 wiki/";
export const ERR_FILES_CTX_SKILLS = "这把外接令牌没有 skills (写共享 skill) 权限, 写不了 skills/; 请颁发人在 群信息 → 群里的 Agent → 这个 Agent 的 管理 → 权限 勾上 写共享 skill, 保存后下一次请求就生效, 不用换令牌";
const CTX_SKILLS_PERM = "skills";

/** core: context/SKILL.md 沿用 context.write.allow; 群层群里的人可写, 外接令牌只写 memory/ wiki/, 有 skills 权限再加 skills/; 其余层只有主账号。 */
export const filesWriteCore = (core: Core) => async (x: FilesWriteAllowIn): Promise<FilesWriteAllowOut> => {
  if (x.kind === "context" && x.level !== "workspace") return contextWriteAllow(core, { room: x.room, level: x.level, scope: x.scope, actor: x.actor, role: x.role, owner: x.owner, via: x.via });
  if (x.level !== "room") return x.owner ? { allow: true } : { allow: false, reason: ERR_FILES_OWNER_ONLY };
  if (!x.owner && !x.role) return { allow: false, reason: ERR_FILES_NOT_MEMBER };
  if (x.via === "ctx" && x.kind === "skill" && !x.perms?.includes(CTX_SKILLS_PERM)) return { allow: false, reason: ERR_FILES_CTX_SKILLS };
  if (x.via === "ctx" && x.kind !== "memory" && x.kind !== "wiki" && x.kind !== "skill") return { allow: false, reason: ERR_FILES_CTX_KIND };
  return { allow: true };
};

export const filesWriteAllow = (core: Core, x: FilesWriteAllowIn) => aop.run(core, POINT_FILES_WRITE_ALLOW, x, filesWriteCore(core));
