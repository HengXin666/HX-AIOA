import { CLOUD_AGENT_PLUGIN, CTX_SCOPE_KIND_LABEL, DOMAIN_TARGET_PREFIX, connectGateway, connectRoute, type AgentKind, type AgentMode, type CtxGrant, type CtxGrantTarget, type CtxScope } from "@hx-aioa/protocol";
import type { CloudAgentHub } from "../cloud-agent/plugin";
import type { Core } from "../core";
import { ApiFail } from "../http";
import { ERR_TARGET_KIND, ERR_TARGET_SHAPE } from "./constants";
import { ownerSees } from "../room-access";

/** 颁发账号看不看得到这个群: 主人同 ownerSees; 子号是成员, 或按 #259 看得到群所在项目。 */
export function issuerSees(core: Core, uid: string, channel: string): boolean {
  if (uid === core.users.ownerId()) return ownerSees(core, channel);
  return !!core.rooms.member(channel, uid) || core.projects.canSeeChat(uid, channel);
}

// 范围里的域 id 带 "d:" 前缀, 库里的域 id 不带
export const domainOf = (scope: Extract<CtxScope, { kind: "domain" }>) => (scope.id.startsWith(DOMAIN_TARGET_PREFIX) ? scope.id.slice(DOMAIN_TARGET_PREFIX.length) : scope.id);

/** 范围的中文说明, 填进接入语: 项目 "产品组"; 名字找不到时给 id。 */
export function scopeText(core: Core, scope: CtxScope): string {
  const name = (() => {
    switch (scope.kind) {
      case "room":
        return core.chats.chat(scope.channel)?.title || scope.channel;
      case "domain": {
        const d = core.projects.domain(domainOf(scope));
        return d ? `${core.projects.project(d.project)?.name ?? d.project} / ${d.name}` : scope.id;
      }
      case "project":
        return core.projects.project(scope.id)?.name ?? scope.id;
      case "workspace":
        return core.projects.workspace(scope.id)?.name ?? scope.id;
    }
  })();
  return `${CTX_SCOPE_KIND_LABEL[scope.kind]} "${name}"`;
}

/** 群在不在范围里: 按 chat_place 实时算, 新放进来的群自动算。 */
export function inScope(core: Core, scope: CtxScope, channel: string): boolean {
  switch (scope.kind) {
    case "room":
      return channel === scope.channel;
    case "domain":
      return core.projects.placeOf(channel)?.domain === domainOf(scope);
    case "project":
      return core.projects.projectOf(channel) === scope.id;
    case "workspace": {
      const p = core.projects.projectOf(channel);
      return !!p && core.projects.project(p)?.workspace === scope.id;
    }
  }
}

/** 接入时选的网关账号 (#640 #693): 先验形状与接法, 再验网关属于颁发人, Agent 与账号存在。 */
export async function checkTarget(core: Core, uid: string, kind: AgentKind, v: unknown, mode?: AgentMode): Promise<CtxGrantTarget | undefined> {
  const target = targetArg(kind, v, mode);
  if (!target) return target;
  if (!core.l2a.on(CLOUD_AGENT_PLUGIN, uid)) throw new ApiFail(403, "forbidden", "没有云 Agent 网关");
  const svc = (core.l2a.get(CLOUD_AGENT_PLUGIN) as CloudAgentHub).of(uid);
  if (!(await svc.list()).some((g) => g.id === target.gateway)) throw new ApiFail(403, "forbidden", "网关不属于你");
  const ws = await svc.workspace(target.gateway);
  const agent = ws.agents.find((a) => a.id === target.agentId);
  if (!agent) throw new ApiFail(400, "bad_request", "Agent 不存在");
  if (target.accountId && agent.accountId && target.accountId !== agent.accountId) throw new ApiFail(400, "bad_request", "账号对不上");
  return target;
}

/** 只验形状与接法 (纯函数, 供不查网关的调用方复用): 能不能直送看协议接法表 CONNECT_SPECS (#693), 本地 Agent 不行。 */
export function targetArg(kind: AgentKind, v: unknown, mode?: AgentMode): CtxGrantTarget | undefined {
  if (v === undefined || v === null) return undefined;
  if (!connectGateway(connectRoute(kind, mode))) throw new ApiFail(400, "bad_request", ERR_TARGET_KIND);
  const t = v as Record<string, unknown>;
  const ok = (x: unknown) => typeof x === "string" && x.trim().length > 0 && x.length <= 128;
  if (typeof v !== "object" || !ok(t.gateway) || !ok(t.agentId) || (t.accountId !== undefined && !ok(t.accountId))) throw new ApiFail(400, "bad_request", ERR_TARGET_SHAPE);
  return { gateway: String(t.gateway).trim(), agentId: String(t.agentId).trim(), ...(t.accountId ? { accountId: String(t.accountId).trim() } : {}) };
}

/** 群主关了外接, 或群已删除。 */
export function ctxClosed(core: Core, channel: string): boolean {
  const meta = core.chats.chat(channel);
  return !!meta && (meta.ctx === false || !!meta.deleted);
}

/** 令牌看得到这个群 = 颁发账号看得到 ∩ 范围 ∩ 群没关外接。 */
export function ctxSees(core: Core, g: Pick<CtxGrant, "uid" | "scope">, channel: string): boolean {
  return !!channel && inScope(core, g.scope, channel) && !ctxClosed(core, channel) && issuerSees(core, g.uid, channel);
}

function candidates(core: Core, scope: CtxScope): string[] {
  const places = (projects: string[]) => core.projects.places(projects).map((p) => p.channel);
  switch (scope.kind) {
    case "room":
      return [scope.channel];
    case "domain": {
      const d = core.projects.domain(domainOf(scope));
      return d ? core.projects.places([d.project]).filter((p) => p.domain === d.id).map((p) => p.channel) : [];
    }
    case "project":
      return places([scope.id]);
    case "workspace":
      return places(core.projects.projects(scope.id).map((p) => p.id));
  }
}

/** 令牌 (或将要颁发的令牌) 当前看得到的全部群。 */
export function ctxRooms(core: Core, g: Pick<CtxGrant, "uid" | "scope">): string[] {
  return candidates(core, g.scope).filter((ch) => ctxSees(core, g, ch));
}

/** 颁发时校验: 颁发账号看得到这个工作区 / 项目 / 域 / 群。 */
export function issuerSeesScope(core: Core, uid: string, scope: CtxScope): boolean {
  const owner = uid === core.users.ownerId();
  switch (scope.kind) {
    case "room":
      return issuerSees(core, uid, scope.channel);
    case "domain": {
      const d = core.projects.domain(domainOf(scope));
      return !!d && (owner || core.projects.canSee(uid, d.project));
    }
    case "project":
      return !!core.projects.project(scope.id) && (owner || core.projects.canSee(uid, scope.id));
    case "workspace":
      return !!core.projects.workspace(scope.id) && (owner || core.projects.isSys(uid) || !!core.projects.workspaceRole(scope.id, uid));
  }
}
