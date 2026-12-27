import { CAP_AGENT_GATEWAY, bridgeGrantOf, type AgentsMirror, type CtxGrant, type CtxRelayAgents, type CtxRelayAgentsGw } from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import type { CloudAgentHub } from "../cloud-agent/plugin";
import { capOn } from "../plugins/caps";
import { bookMirror, quotaBookOf } from "../cloud-agent/quota-known";
import { wholeMirror } from "./dispatch";
import { PREFIX } from "../cloud-agent/service";
import type { Core } from "../core";
import { runsOf } from "../cloud-agent/bridge-runs";
import { failWindow, refusedOf } from "./dispatch-fail";
import { fillPlan } from "./quota-fill";
import { marksOf } from "./quota-out";
import { grantOwnerOf } from "./store-gone";

// 人员池读副本 (#1803): 颁发人调度状态与额度读数簿的镜像 (读副本合成用), 推送见 agents-mirror.ts
const PERM = "dispatch";
const BRIDGE_KIND = "cloud-user";
export type Frame = Omit<CtxRelayAgents, "ts">;

/** 这把令牌此刻的人员池镜像; 不能调度 (没 dispatch, 颁发人没开云 Agent 插件) 给 null。 */
export async function agentsMirrorOf(core: Core, g: CtxGrant, now = Date.now()): Promise<Frame> {
  const hub = g.perms.includes(PERM) ? capOn<CloudAgentHub>(core, CAP_AGENT_GATEWAY, g.uid) : undefined;
  if (!hub) return { t: "ctx_relay_agents", mirror: null };
  const svc = hub.of(g.uid);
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
    books: list.map((x) => {
      const b = bookMirror(g.uid, x.id, fillPlan(g.uid, x.id), now);
      const whole = wholeMirror(svc, x.id, quotaBookOf(g.uid, x.id, now).rows, now);
      return whole ? { ...b, whole } : b;
    }),
    // 近 3 天, 与 ctx agents?pick=1 和调度统计同一口径 (#1736)
    fails: failWindow(core, () => true, now, (gid) => grantOwnerOf(core, gid) === g.uid).counts,
    core: aop.bare(core, "ctx.dispatch.agents", { grant: g, quota: true }) && aop.bare(core, "ctx.dispatch.pick", { grant: g, agents: [] }) && aop.bare(core, "ctx.dispatch.recycle", { grant: g, gateway: "", agentIds: [] }),
  };
  return { t: "ctx_relay_agents", mirror, gw };
}
