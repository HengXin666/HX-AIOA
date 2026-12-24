// Agent 能力 op 的模板管线切点 (#1042 #1168, 设计 docs/design/agent-ops.md 第 4 节): 每个 op 一组 op.<id>.<段>, 契约按段只登记一次 (键写 op.*.<段>)
// 现在只有 run 段: 外接令牌与群密钥的路由都经服务端 runOp 包一层 (server/src/aop/op.ts), 其余段 (parse / authorize / meter / emit / render / observe) 留后
import { ctx, scalar, REACH_DEPLOY, type AopPointDef } from "./aop-def";

export const AOP_OP_POINTS = {
  // op 的实现: op 是 ops-agent.ts 的 id, uid 是调用方账号 (外接令牌的颁发人, 登录的成员), key 是群密钥 id; res 是这个接口的回应, 插件可有条件短路或整个换掉
  "op.*.run": {
    run: "server",
    sync: false,
    subject: "issuer",
    subjectAt: "uid", reach: REACH_DEPLOY,
    input: { op: ctx("string"), method: ctx("string"), path: ctx("string"), uid: ctx("string?"), key: ctx("string?"), grant: ctx("CtxGrant?"), req: ctx("Request") },
    output: { res: scalar("Response") },
    core: "core:op-impl (server/src/aop/op.ts runOp: 路由表里这个接口原来的处理函数)",
    issue: "#1168",
  },
} as const satisfies Record<`op.*.${string}`, AopPointDef>;

// 段名与具体切点 id 的类型: op.<任意 op id>.<段>
export type AopOpStage = keyof typeof AOP_OP_POINTS extends `op.*.${infer S}` ? S : never;
export type AopOpPoint = `op.${string}.${AopOpStage}`;
const OP_POINT = /^op\.(.+)\.([\w-]+)$/;

/** 具体切点 (op.msg.send.run) 的契约: 按段取 op.*.<段>; 不是 op 切点给 undefined。 */
export function aopOpDef(point: string): AopPointDef | undefined {
  const m = OP_POINT.exec(point);
  return m ? (AOP_OP_POINTS as Record<string, AopPointDef>)[`op.*.${m[2]}`] : undefined;
}
