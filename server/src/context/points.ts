import { POINT_CONTEXT_WRITE_ALLOW, type ContextWriteAllowIn, type ContextWriteAllowOut, type FilesWriteAllowIn, type FilesWriteAllowOut } from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import type { Core } from "../core";

// 共享上下文的切点 (#2127): 谁能改哪层由这里的 core: 定, 插件在同名切点上包切面 (收紧到群主, 放宽到项目管理员, 改完要上级确认等); 作用域文件 (#2263) 的 files.write.allow 同族, core: 在 space/points.ts
export type ContextPoints = {
  "context.write.allow": { in: ContextWriteAllowIn; out: ContextWriteAllowOut };
  "files.write.allow": { in: FilesWriteAllowIn; out: FilesWriteAllowOut };
};

export const ERR_CONTEXT_OWNER_ONLY = "项目层与域层只有主账号能改";
export const ERR_CONTEXT_NOT_MEMBER = "不在这个群里, 不能改本群的共享上下文";
export const ERR_CONTEXT_NEED_SEND = "外接令牌缺少 send 权限, 不能改共享上下文";

/** core: 群层群里的人都能改 (Agent 用户是第一公民, 改了留修订记录); 项目与域层只有主账号。 */
export const contextWriteCore = async (x: ContextWriteAllowIn): Promise<ContextWriteAllowOut> => {
  if (x.level !== "room") return x.owner ? { allow: true } : { allow: false, reason: ERR_CONTEXT_OWNER_ONLY };
  return x.owner || x.role ? { allow: true } : { allow: false, reason: ERR_CONTEXT_NOT_MEMBER };
};

export const contextWriteAllow = (core: Core, x: ContextWriteAllowIn) => aop.run(core, POINT_CONTEXT_WRITE_ALLOW, x, contextWriteCore);
