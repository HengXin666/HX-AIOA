// 切点契约登记表的一段 (#2127): 共享上下文 (群绑定的活规章 skill) 与作用域文件 (#2263); 由 aop.ts 合并成 AOP_POINTS
import { ctx, scalar, REACH_ROOM, type AopPointDef } from "./aop-def";

export const AOP_POINTS_CONTEXT = {
  // 谁能改哪一层: level 是 项目 / 域 / 群, role 是改的人在本群的身份 (外接令牌按颁发人), owner 是部署主账号; core: 群层群成员都能改, 项目与域层只有主账号, 外接令牌还要 send
  "context.write.allow": {
    run: "server",
    sync: false,
    subject: "sender",
    subjectAt: "actor.id",
    reach: REACH_ROOM,
    input: { room: ctx("string"), level: ctx("ContextLevel"), scope: ctx("string"), actor: ctx("ContextUser"), role: ctx("RoomRole?"), owner: ctx("boolean"), via: ctx("string") },
    output: { allow: scalar("boolean"), reason: scalar("string?") },
    core: "core:context-write (server/src/context/points.ts)",
    issue: "#2127",
  },
  // 作用域文件 (#2263) 谁能写哪层的哪个路径: kind 由路径首段定, via 区分账号与外接令牌; core: 群层成员可写, 外接令牌在群层只写 memory/ wiki/ (有 skills 权限再加 skills/, #2313, 入参 perms 是令牌权限), 项目 / 域 / 工作区层只有主账号, context/SKILL.md 沿用 context.write.allow
  "files.write.allow": {
    run: "server",
    sync: false,
    subject: "sender",
    subjectAt: "actor.id",
    reach: REACH_ROOM,
    input: { room: ctx("string"), level: ctx("FileLevel"), scope: ctx("string"), path: ctx("string"), kind: ctx("FileKind"), actor: ctx("FileUser"), role: ctx("RoomRole?"), owner: ctx("boolean"), via: ctx("string"), perms: ctx("CtxPerm[]?") },
    output: { allow: scalar("boolean"), reason: scalar("string?") },
    core: "core:files-write (server/src/space/points.ts)",
    issue: "#2263",
  },
} as const satisfies Record<string, AopPointDef>;
