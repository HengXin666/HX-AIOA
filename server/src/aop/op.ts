import type { AopOpPoint } from "@hx-aioa/protocol";
import type { Core, Handler, Principal } from "../core";
import type { OpRunIn } from "../ctx/grant-points";
import { aop } from "./run";

// Agent 能力 op 的模板管线 (#1042, 设计 docs/design/agent-ops.md 第 4 节): 现在只有 run 段, 切点 op.<id>.run, 契约 op.*.run (协议 aop-points-op.ts)
// 外接令牌 (ctx/route.ts) 与群密钥 (viaOp) 的路由都经这里; 插件对 op.<id>.run 挂切面即可改回应, 短路或整个换掉, 别的 op 不受影响
export type OpCall = Omit<OpRunIn, "op">;

/** 跑一个 op 的 run 段: impl 是这个接口原来的处理函数 (core:); 没有切面时与直调一样, 抛出的 ApiFail 照旧交给路由层。 */
export function runOp(core: Core, op: string, input: OpCall, impl: () => Response | Promise<Response>): Promise<Response> {
  const point = `op.${op}.run` as AopOpPoint;
  return aop.run(core, point, { op, ...input }, async () => ({ res: await impl() })).then((o) => o.res);
}

const uidOf = (who: Principal): string | undefined => (who.owner ? who.user?.id : who.member?.user.id);

/** 路由表 (core.route) 里属于 Agent 的接口: 处理函数经 runOp, op 是协议 ops-agent.ts 里的 id。 */
export const viaOp =
  (op: string, h: Handler): Handler =>
  (c) => {
    const uid = uidOf(c.who);
    return runOp(c.core, op, { method: c.req.method, path: c.url.pathname, req: c.req, ...(uid ? { uid } : {}), ...(c.who.owner ? {} : { key: c.who.key.id }) }, () => h(c));
  };
