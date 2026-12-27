// 切点契约登记表的一段 (#2127): 共享上下文 (群绑定的活规章 skill); 由 aop.ts 合并成 AOP_POINTS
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
} as const satisfies Record<string, AopPointDef>;
