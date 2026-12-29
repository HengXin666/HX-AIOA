import { CODEREVIEW_PLUGIN, CTX_TOKEN_PREFIX, dispatchPickCore, type CtxGatewayAgent, type CtxGrant } from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import { mintSecret } from "../auth";
import type { Core } from "../core";
import { agentsCore } from "../ctx/dispatch";
import { pluginGrantActions } from "../ctx/grant-actions";
import { issueGrant, revokeGrant } from "../ctx/grant-points";
import type { GrantReq } from "../ctx/store";
import { pluginGroup } from "../plugins/sdk/notify";
import { CR_GRANT_TTL_MS, CR_GROUP_TITLE, CR_NO_AGENT, CR_SUBMIT_ACTION, crAgentName } from "./constants";
import type { CrPickIn, CrPickOut } from "./points";

// 选人 (#2273 S4, 切点 codereview.reviewer.pick 的 core): 铸本轮令牌, 用它的名义列人员池并选人, 绑上目标; 不发会话
const DISPATCH = "dispatch";
const WS_UNBOUND = "要了工作区但没接上 (仓库配置人的工作区没给这把令牌), 本轮只看 diff";

const accountOf = (a: CtxGatewayAgent) => a.accountId ?? a.agentId;

/** 本轮令牌: 颁发人是仓库配置人, 范围是插件群 (会话回复归档进去, 主人可旁观), 只读, 另只放行 submit; 工作区模式时要工作区。 */
async function mint(core: Core, x: CrPickIn, now: number) {
  const channel = pluginGroup(core, CODEREVIEW_PLUGIN, x.uid, CR_GROUP_TITLE);
  const workspace = x.mode === "workspace";
  const req: GrantReq = { kind: "cloud-user", name: crAgentName(x.number, x.n), scope: { kind: "room", channel }, perms: ["read"], ttlMs: CR_GRANT_TTL_MS, actions: pluginGrantActions(core, CODEREVIEW_PLUGIN, [CR_SUBMIT_ACTION]), ...(workspace ? { workspace } : {}) };
  const minted = await mintSecret(CTX_TOKEN_PREFIX);
  return core.ctx.store.batchGrants(() => issueGrant(core, { uid: x.uid, req, minted, now, workspace }));
}

/** 人员池里可派的第一个 (按 ctx.dispatch.pick 的档排), 跳过 exclude 里的账号; pool 是网关分组 (名或 id), 空为全部。 */
async function choose(core: Core, g: CtxGrant, x: CrPickIn): Promise<CtxGatewayAgent | undefined> {
  // 选人要 dispatch 权限: 只在内存里给这一次, 令牌本身仍只读
  const by: CtxGrant = { ...g, perms: [...g.perms, DISPATCH] };
  const { agents } = await aop.run(core, "ctx.dispatch.agents", { grant: by, quota: true, ...(x.pool ? { group: x.pool } : {}) }, agentsCore(core));
  const { pick } = await aop.run(core, "ctx.dispatch.pick", { grant: by, agents }, async (y) => dispatchPickCore(y.agents));
  return pick.find((a) => !x.exclude.includes(accountOf(a)));
}

/** codereview.reviewer.pick 的 core: 没人可派或中途出错都收回刚铸的令牌。 */
export const pickCore =
  (core: Core) =>
  async (x: CrPickIn): Promise<CrPickOut> => {
    const out = await mint(core, x, Date.now());
    const g = out.grant;
    try {
      const a = await choose(core, g, x);
      if (!a) {
        await revokeGrant(core, g, "end");
        return { mode: x.mode, why: CR_NO_AGENT };
      }
      const bound: CtxGrant = { ...(core.ctx.store.grant(g.id) ?? g), target: { gateway: a.gateway, agentId: a.agentId, ...(a.accountId ? { accountId: a.accountId } : {}) } };
      core.ctx.store.update(bound);
      const degraded = x.mode === "workspace" && !out.workspace;
      return { grant: bound, token: out.token, name: a.name, mode: degraded ? "diff" : x.mode, ...(degraded ? { why: WS_UNBOUND } : {}) };
    } catch (e) {
      await revokeGrant(core, g, "end").catch(() => undefined);
      throw e;
    }
  };
