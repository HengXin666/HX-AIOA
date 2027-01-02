// 切点契约登记表的一段 (#2424): 推进器, 停滞指纹, 单任务预算, 全局急停; 由 aop.ts 合并成 AOP_POINTS
import { ctx, list, scalar, REACH_DEPLOY, type AopPointDef } from "./aop-def";

const ISSUE = "#2424";
const DEPLOY = { run: "server", sync: false, subject: "deploy", subjectAt: "uid", reach: REACH_DEPLOY, issue: ISSUE } as const;

export const AOP_POINTS_ADVANCE = {
  // 可派集合: 待开工, 前置都 done, 议题无有效负责人租约, 不在等主人, 预算没熔断; 插件可加减条目
  "ctx.advance.plan": { ...DEPLOY, input: { uid: ctx("string"), now: ctx("number") }, output: { ready: list("CtxAdvanceReady[]"), held: list("{id,why}[]") }, core: "core:advance-plan (server/src/ctx/advance.ts planCore, 判定 advanceReady)" },
  // 给一条可派的排候选: core 复用 ctx.dispatch.pick 的排序 (rankDispatch), 这一轮已派过的不再选; 插件可按能力过滤
  // locals / local (#2492): 派活方颁发人名下的本地行, core 按 localPickCore 过滤排序 (taken 里记 local:<令牌 id>); 本地一路不论开关都只记影子
  "ctx.advance.pick": { ...DEPLOY, input: { uid: ctx("string"), ready: ctx("CtxAdvanceReady"), agents: ctx("CtxGatewayAgent[]"), taken: ctx("string[]"), locals: ctx("CtxLocalAgent[]?") }, output: { order: list("CtxGatewayAgent[]"), local: list("CtxLocalAgent[]?") }, core: "core:advance-pick (server/src/ctx/advance.ts pickCore, 本地一侧协议 localPickCore)" },
  // 真派: 影子只记第一个候选; on 过 ctx.dispatch.gate, 经 ctx.dispatch.send 发, 回写看板行并在群里说明
  "ctx.advance.send": { ...DEPLOY, input: { uid: ctx("string"), ready: ctx("CtxAdvanceReady"), order: ctx("CtxGatewayAgent[]"), mode: ctx("CtxAdvanceMode"), lead: ctx("CtxGrant") }, output: { outcome: scalar("string"), to: scalar("string?") }, core: "core:advance-send (server/src/ctx/advance.ts advSendCore)" },
  // 停滞指纹: 最近几次 diff 哈希 / 测试通过数 / 工具调用序列; after 没配只给候选 (影子)
  "ctx.stall.judge": { ...DEPLOY, input: { uid: ctx("string"), who: ctx("string"), prints: ctx("StallPrint[]"), after: ctx("number?") }, output: { stalled: scalar("boolean"), candidate: scalar("boolean"), same: scalar("number") }, core: "core:stall-judge (protocol stallJudgeCore)" },
  // 单任务预算: 写了的每项比一次, 超了议题转 failed:budget
  "ctx.budget.check": { ...DEPLOY, input: { uid: ctx("string"), topic: ctx("number"), budget: ctx("TaskBudget"), spent: ctx("TaskSpent"), now: ctx("number") }, output: { ok: scalar("boolean"), over: scalar("BudgetOver?") }, core: "core:budget-check (protocol budgetCheckCore)" },
  // 全局急停: 所有往 Agent 发东西的出口先过它; core 读主人设置 dispatch.paused 与议题预算熔断
  "ctx.dispatch.gate": { ...DEPLOY, input: { uid: ctx("string"), exit: ctx("DispatchExit"), by: ctx("string"), room: ctx("string?"), topic: ctx("number?"), to: ctx("string?") }, output: { pass: scalar("boolean"), paused: scalar("boolean?"), reason: scalar("string?") }, core: "core:dispatch-gate (server/src/ctx/dispatch-gate.ts gateCore)" },
} satisfies Record<string, AopPointDef>;
