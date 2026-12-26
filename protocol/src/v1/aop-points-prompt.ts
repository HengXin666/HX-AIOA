// 切点契约登记表的一段 (#1780): 提示词特化模型; 由 aop.ts 合并成 AOP_POINTS
// prompt.model: 一份提示词在某个特化模型下的生效正文; core: 走模型链 (最近一份改写 > 旧的整份覆盖 > 默认), 插件可叠加 (比如按平台再改一节)
// 同步: 接入语, 专属指令, 触发包等都在同步路径上取正文, 只收纯内存切面; 没有主体账号 (部署级, 主账号的设置), 链退回任一账号启用
import { ctx, scalar, REACH_DEPLOY, type AopPointDef } from "./aop-def";

export const AOP_POINTS_PROMPT = {
  "prompt.model": {
    run: "server",
    sync: true,
    subject: "deploy",
    reach: REACH_DEPLOY,
    input: { id: ctx("PromptId"), model: ctx("string") },
    output: { text: scalar("string") },
    core: "core:spec-model (server/src/prompts/store.ts PromptStore.resolved: 协议 spec-model.ts resolveSpec 按模型链取正文)",
    issue: "#1780",
  },
} as const satisfies Record<string, AopPointDef>;
