import { CLOUD_AGENT_PLUGIN, bridgeGrantOf, dispatchFailCounts, type AgentsMirror, type CtxGrant, type CtxRelayAgents, type CtxRelayAgentsGw } from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import type { CloudAgentHub } from "../cloud-agent/plugin";
import { knownOf } from "../cloud-agent/quota-known";
import { PREFIX } from "../cloud-agent/service";
import type { Core } from "../core";
import { runsOf } from "../cloud-agent/bridge-runs";
import { failRows, refusedOf } from "./dispatch-fail";
import { marksOf } from "./quota-out";
import { lastLeftOf, quotaStateKnown } from "./quota-watch";

// 人员池读副本 (#1803): 颁发人调度状态的镜像 (读副本合成用), 推送见 agents-mirror.ts
const PERM = "dispatch";
const BRIDGE_KIND = "cloud-user";
export type Frame = Omit<CtxRelayAgents, "ts">;

/** 这把令牌此刻的人员池镜像; 不能调度 (没 dispatch, 颁发人没开云 Agent 插件) 给 null。 */
export async function agentsMirrorOf(core: Core, g: CtxGrant, now = Date.now()): Promise<Frame> {
  if (!g.perms.includes(PERM) || !core.l2a?.on(CLOUD_AGENT_PLUGIN, g.uid)) return { t: "ctx_relay_agents", mirror: null };
  const svc = (core.l2a.get(CLOUD_AGENT_PLUGIN) as CloudAgentHub).of(g.uid);
  const list = await svc.list();
  const gw: CtxRelayAgentsGw[] = [];
  const runs: AgentsMirror["runs"] = {};
  for (const x of list) {
    const d = await svc.direct(x.id);
    gw.push({ id: x.id, base: d.base + PREFIX, token: d.token });
    runs[x.id] = await runsOf(core, svc, x.id, now);
  }
  const grants = core.ctx.store.grants(g.uid).filter((x) => x.kind === BRIDGE_KIND && !!x.target && x.expires > now);
  const rooms = grants.filter((x) => x.scope.kind === "room");
  const last = core.ctx.store.bridgeLatestMany(rooms.map((x) => x.id));
  const watch = core.ctx.store.live(now).flatMap((x) => (x.uid === g.uid && x.scope.kind === "room" && x.target?.accountId ? [{ gateway: x.target.gateway, accountId: x.target.accountId, expires: x.expires, settled: quotaStateKnown(x.id) }] : []));
  const input = { grant: g, quota: true };
  const mirror: AgentsMirror = {
    gateways: list.map((x) => ({ id: x.id, name: x.name })),
    bridges: rooms.map((x) => bridgeGrantOf(x, last.get(x.id) ?? null)),
    targets: grants.map((x) => ({ gateway: x.target!.gateway, agentId: x.target!.agentId, expires: x.expires })),
    refused: [...refusedOf(core, g.uid)].map(([k, r]) => {
      const [gateway, agentId] = k.split("\u0000");
      return { gateway: gateway!, agentId: agentId!, r };
    }),
    runs,
    marks: marksOf(g.uid, now),
    known: knownOf(g.uid),
    watch,
    left: lastLeftOf(g.uid),
    fails: dispatchFailCounts(failRows(core, g.uid)),
    core: aop.bare(core, "ctx.dispatch.agents", input) && aop.bare(core, "ctx.dispatch.pick", { grant: g, agents: [] }) && aop.bare(core, "ctx.dispatch.recycle", { grant: g, gateway: "", agentIds: [] }),
  };
  return { t: "ctx_relay_agents", mirror, gw };
}

