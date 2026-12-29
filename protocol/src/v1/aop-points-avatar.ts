// 切点契约登记表的一段 (#2123): 头像统一 (谁的头像指向哪里, 画哪张, 有哪些包, 没设用哪个包, 谁能改); 由 aop.ts 合并成 AOP_POINTS
import { ctx, list, scalar, REACH_DEPLOY, type AopPointDef } from "./aop-def";

export const AOP_POINTS_AVATAR = {
  // 画哪张 (服务端算好下发 shown, 两端只画): 自己那行 > 跟到的网关账号 > 品牌 > 默认包按 key 在 hashSpan 里取; 插件可换图或整个替换
  "avatar.resolve": {
    run: "server",
    sync: false,
    subject: "deploy",
    reach: REACH_DEPLOY,
    input: { holder: ctx("AvatarHolder"), kind: ctx("AvatarKind"), key: ctx("string"), own: scalar("AvatarRef?"), follow: scalar("AvatarRef?"), follows: ctx("AvatarHolder?"), brand: scalar("boolean?"), defaults: ctx("AvatarDefaults"), packs: ctx("AvatarPack[]") },
    output: { shown: scalar("AvatarShown"), from: scalar("AvatarFrom") },
    core: "core:avatar-resolve (server/src/avatar/points.ts resolveShown, 协议 avatar.ts resolveAvatar; 落到默认包且认得品牌时给空, 两端画品牌)",
    issue: "#2123",
  },
  // 有哪些头像包: 内置 (协议 BUILTIN_PACKS) + 主人传的用户包 (avatar_pack 表) + 插件清单顶层 avatarPacks (#2123 P4); 插件可再加包或藏包
  "avatar.packs": {
    run: "server",
    sync: false,
    subject: "viewer",
    subjectAt: "uid",
    reach: REACH_DEPLOY,
    input: { uid: ctx("string?") },
    output: { packs: list("AvatarPack[]") },
    core: "core:avatar-packs (server/src/avatar/points.ts avatarPacks)",
    issue: "#2123",
  },
  // 没设头像时某一类对象用哪个包 (null 是不套包): core 读主人设置 avatarDefaults, 没设用协议 AVATAR_DEFAULTS
  "avatar.default": {
    run: "server",
    sync: false,
    subject: "deploy",
    reach: REACH_DEPLOY,
    input: { kind: ctx("AvatarKind") },
    output: { pack: scalar("string | null") },
    core: "core:avatar-default (server/src/avatar/points.ts avatarDefault)",
    issue: "#2123",
  },
  // 改头像 / 默认包 / 用户包的唯一入口: core 主人能改全部, 令牌颁发人能改自己令牌那行 (沿用 agent.grant.profile); 放行后写库并双写老字段; 插件可收紧或接管
  "avatar.set": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "by",
    reach: REACH_DEPLOY,
    input: { by: ctx("string"), owner: ctx("boolean"), change: scalar("AvatarChange") },
    output: { ok: scalar("boolean"), status: scalar("number?"), reason: scalar("string?"), pack: scalar("AvatarPack?") },
    core: "core:avatar-set (server/src/avatar/set.ts applyChange)",
    issue: "#2123",
  },
} as const satisfies Record<string, AopPointDef>;
