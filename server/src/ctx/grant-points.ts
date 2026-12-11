import { AGENT_INIT_VERSION, DISPATCH_MODE_DEFAULT, type AgentDispatched, type AgentSessionReset, type CtxGrant, type DispatchMode, type SessionTarget } from "@hx-aioa/protocol";
import type { Minted } from "../auth";
import { CODE_CONFLICT } from "../constants";
import type { Core } from "../core";
import { ApiFail } from "../http";
import { ERR_CTX_NO_GATEWAY, ERR_CTX_NO_SESSION } from "./constants";
import type { PluginContext } from "../plugins/sdk/types";
import type { GrantReq } from "./store";

// 外接令牌的颁发与吊销是具名切点 (#612 P7, 设计 docs/design/workspace-mapping.md 第 5 节): 内核的默认实现是最里层的 core:, 插件切面包在外面
// 切点运行时 (#578 P1) 落地前的最小版: 只这三个点, 按插件 id 排, 有账号启用的插件才进链; P1 落地后换成 aop.run, 形状不变
export type GrantCause = "revoke" | "end" | "prune" | "workspace";
export type GrantPoints = {
  // workspace: 颁发请求要不要同时接入工作区; 结果的 workspace 是挂上的 hxoa 连接令牌 id
  "agent.grant.issue": { in: { uid: string; req: GrantReq; minted: Minted; now: number; workspace: boolean }; out: { grant: CtxGrant; token: string; workspace?: { tok: string } } };
  // pending: 关联的代码权限没收回成 (hxoad 离线), 等它在线补删
  "agent.grant.revoke": { in: { grant: CtxGrant; cause: GrantCause }; out: { revoked: boolean; pending?: boolean } };
  // 网页指引里 ctx 登录之后还要给的登录段 (如 hxoa), 按外接令牌明文现算, 不落库
  "agent.grant.login": { in: { grant: CtxGrant; token: string }; out: { logins: string[] } };
  // 云 Agent 会话 (#612 P12, 设计第 7 节): 派活与重置; by 是操作人, base 是 AIOA 地址, version 是初始化提示当前版本
  "agent.session.dispatch": { in: { grant: CtxGrant; by: string; text: string; mode: DispatchMode; target?: SessionTarget; base: string; version: number; now: number }; out: AgentDispatched };
  "agent.session.reset": { in: { grant: CtxGrant; by: string; base: string; version: number; now: number }; out: AgentSessionReset };
  // 发到云 Agent 网关: uid 是颁发人, 网关要是他的; 有 projectId 发到那个对话, 只有 accountId 先新开对话 (标题 title), 都没有发到 Agent 当前对话
  "agent.session.send": { in: { uid: string; gateway: string; agentId: string; accountId?: string; projectId?: string; title: string; text: string }; out: { accountId?: string; projectId?: string; messageId?: string } };
};
export type GrantPoint = keyof GrantPoints;
type In<P extends GrantPoint> = GrantPoints[P]["in"];
type Out<P extends GrantPoint> = GrantPoints[P]["out"];
export type Next<P extends GrantPoint> = (input?: In<P>) => Promise<Out<P>>;
export type Advice<S, P extends GrantPoint> = (svc: S, jp: { point: P; input: In<P> }, next: Next<P>, ctx: PluginContext) => Promise<Out<P>>;
export type GrantAdvices<S> = { [P in GrantPoint]?: Advice<S, P> };
// 宿主绑好服务与上下文的一层切面
export type BoundAdvice<P extends GrantPoint> = { plugin: string; run: (input: In<P>, next: Next<P>) => Promise<Out<P>> };

const ISSUE = "agent.grant.issue";
const REVOKE = "agent.grant.revoke";
const LOGIN = "agent.grant.login";
const DISPATCH = "agent.session.dispatch";
const RESET = "agent.session.reset";
const SEND = "agent.session.send";
const conflict = (t: string) => async (): Promise<never> => {
  throw new ApiFail(409, CODE_CONFLICT, t);
};

function run<P extends GrantPoint>(core: Core, point: P, input: In<P>, inner: (x: In<P>) => Promise<Out<P>>): Promise<Out<P>> {
  const chain = core.l2a.aspects(point);
  const at = (i: number, x: In<P>): Promise<Out<P>> => {
    const a = chain[i];
    return a ? a.run(x, (y = x) => at(i + 1, y)) : inner(x);
  };
  return at(0, input);
}

/** 颁发: core: 只落外接令牌。 */
export const issueGrant = (core: Core, input: In<typeof ISSUE>) => run(core, ISSUE, input, async (x) => core.ctx.store.add(x.uid, x.req, x.minted, x.now));

/** 吊销的唯一入口 (令牌页, Agent 自己结束, 每天清理, 群信息工作区段): core: 删外接令牌并放掉它的监听。 */
export const revokeGrant = (core: Core, grant: CtxGrant, cause: GrantCause) =>
  run(core, REVOKE, { grant, cause }, async (x) => {
    const revoked = core.ctx.store.revoke(x.grant.uid, x.grant.id);
    if (revoked) core.ctx.revoked(x.grant.id);
    return { revoked };
  });

/** 每天清理: 过期的逐把走吊销切点 (关联的一起清), 再清已不在的令牌的触发记录; 返回删了几把。 */
export async function pruneGrants(core: Core, now = Date.now()): Promise<number> {
  let n = 0;
  for (const g of core.ctx.store.expired(now)) if ((await revokeGrant(core, g, "prune")).revoked) n++;
  return n + core.ctx.store.prune(now);
}

export const grantLogins = (core: Core, grant: CtxGrant, token: string) => run(core, LOGIN, { grant, token }, async () => ({ logins: [] }));

type Defaulted<P extends GrantPoint, K extends keyof In<P>> = Omit<In<P>, K> & Partial<Pick<In<P>, K>>;

/** 派活 (P11 调): core: 没有会话层, 409; 模式默认继续当前会话, 版本默认协议的初始化提示版本。 */
export const dispatchSession = (core: Core, x: Defaulted<typeof DISPATCH, "mode" | "version" | "now">) =>
  run(core, DISPATCH, { mode: DISPATCH_MODE_DEFAULT, version: AGENT_INIT_VERSION, now: Date.now(), ...x }, conflict(ERR_CTX_NO_SESSION));

/** 重置会话: core: 没有会话层, 409。 */
export const resetAgentSession = (core: Core, x: Defaulted<typeof RESET, "version" | "now">) =>
  run(core, RESET, { version: AGENT_INIT_VERSION, now: Date.now(), ...x }, conflict(ERR_CTX_NO_SESSION));

/** 发到网关: core: 没有接上网关, 409。 */
export const sendSession = (core: Core, x: In<typeof SEND>) => run(core, SEND, x, conflict(ERR_CTX_NO_GATEWAY));
