import type { SessionTarget } from "@hx-aioa/protocol";
import type { GrantAdvices } from "../ctx/grant-points";
import type { CloudAgentHub } from "./plugin";

const key = (s: string) => s.trim().toLowerCase();

/**
 * 切点 agent.session.target 上云 Agent 插件的一层 (#612 P11): 第一次给网关接入的云 Agent 派活时, 在颁发人自己登记的网关里
 * 找名字和外接令牌同名的 Agent, 正好一个才给; 没有或不止一个交给下一层 (派活报 "要给网关与 Agent")。
 */
export const SESSION_TARGET_ASPECTS: GrantAdvices<CloudAgentHub> = {
  "agent.session.target": async (hub, jp, next) => {
    const g = jp.input.grant;
    const svc = hub.of(g.uid);
    const found: SessionTarget[] = [];
    for (const gw of await svc.list()) {
      const ws = await svc.workspace(gw.id).catch(() => null);
      for (const a of ws?.agents ?? []) if (key(a.name) === key(g.name)) found.push({ gateway: gw.id, agentId: a.id });
    }
    return found.length === 1 ? { target: found[0]! } : next();
  },
};
