// 切点契约登记表的一段 (#2419, LoLi-PR L4): 本地 Agent 适配器 (状态上报, 进人员池, 取消 / 续跑, 影子换人); 由 aop.ts 合并成 AOP_POINTS
import { ctx, list, scalar, REACH_ROOM, type AopPointDef } from "./aop-def";

export const AOP_POINTS_LOCAL = {
  // 本地 Agent 上报 working / blocked / caps / quota (POST /ctx/status): core 校验后并进状态, 能力补上颁发默认护栏, 能力与阻塞变了才写令牌行, 在线状态里的工作行跟着换
  "agent.local.status": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid",
    reach: REACH_ROOM,
    input: { grant: ctx("CtxGrant"), req: ctx("CtxStatusReq"), prev: ctx("AgentLocalState") },
    output: { state: scalar("AgentLocalState") },
    core: "core:local-status (server/src/ctx/local-status.ts, 协议 applyStatus)",
    issue: "#2419",
  },
  // 人员池并进颁发人的本地令牌 (ctx agents 的 locals): core 是 liveLocals (本地种类, 报到过, 没过期, 不是影子行), 每行带状态句与选人判据; 切面可改行, 过滤或加判据
  "agent.local.pool": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "uid",
    reach: REACH_ROOM,
    input: { uid: ctx("string"), grants: list("CtxGrant[]") },
    output: { rows: list("CtxLocalAgent[]") },
    core: "core:live-locals (server/src/ctx/local-pool.ts, 协议 localLine / localPickBlock)",
    issue: "#2419",
  },
  // 取消 / 续跑指令: 服务端 core 把帧放进目标令牌信箱并推给在线的 ctx listen (离线上线补投, ack 前不出信箱); CLI core 在 Agent GUI 的 ACP 会话里转 session/cancel 或 ckpt/revert + session/resume, 不是 ACP 会话写进触发包交给 Agent
  "agent.local.ctl": {
    run: "both",
    sync: false,
    subject: "issuer",
    input: { by: ctx("CtxGrant?"), to: ctx("CtxGrant?"), ctl: ctx("AgentCtl") },
    output: { frame: scalar("AgentCtlFrame?"), deny: scalar("string?"), via: scalar("string?") },
    core: "core:local-ctl (server/src/ctx/local-ctl.ts 入信箱与推送; cli/src/ctx-local.mjs 转 ACP 或写触发包)",
    issue: "#2419",
  },
  // 本地 Agent 该不该换人 (影子期): core 是协议 localSwapCore, blocked{auth|quota} 记本该换, 有没 ack 的指令记等了多久, 离线又有没 ack 的归失联 (timeout, #2492), 心跳超时 (配了 ctx.local.lost.after, lost / beat) 记 why lost 归 timeout; 影子期只记不换, 记录随对账轮进送达簿, 阈值等 L0 报告
  "agent.local.swap": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "grant.uid",
    reach: REACH_ROOM,
    input: { grant: ctx("CtxGrant"), state: ctx("AgentLocalState"), oldestUnacked: scalar("number?"), online: scalar("boolean?"), lost: scalar("boolean?"), beat: scalar("number?") },
    output: { shadow: scalar("LocalSwapShadow?") },
    core: "core:local-swap-shadow (server/src/ctx/local-swap.ts, 协议 localSwapCore)",
    issue: "#2419",
  },
} as const satisfies Record<string, AopPointDef>;
