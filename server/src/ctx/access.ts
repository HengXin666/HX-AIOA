import { CAP_AGENT_GATEWAY, CTX_SCOPE_KINDS, CTX_SCOPE_KIND_LABEL, CTX_TOPIC_LABEL, DOMAIN_TARGET_PREFIX, connectGateway, connectRoute, type AgentKind, type AgentMode, type CtxGrant, type CtxGrantTarget, type CtxScope } from "@hx-aioa/protocol";
import type { CloudAgentHub } from "../cloud-agent/plugin";
import { capOn } from "../plugins/caps";
import type { Core } from "../core";
import { ApiFail } from "../http";
import { ERR_CTX_SCOPE, ERR_SCOPE_READ_OFF, ERR_TARGET_KIND, ERR_TARGET_SHAPE, scopeLeak } from "./constants";
import { ctxCanSee, ownerSeesRoom } from "../perm";
import { aop } from "../aop/run";

/** 颁发账号看不看得到这个群: 主人经切点 perm.check (room.see); 子号是成员, 或按 #259 看得到群所在项目。 */
export function issuerSees(core: Core, uid: string, channel: string): boolean {
  if (uid === core.users.ownerId()) return ownerSeesRoom(core, channel);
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
  const text = `${CTX_SCOPE_KIND_LABEL[scope.kind]} "${name}"`;
  // 议题范围 (#844): 议题 "登录页白屏" (群 "开发组")
  if (scope.kind !== "room" || !scope.topic) return text;
  return `${CTX_TOPIC_LABEL} "${core.chats.topics.get(scope.topic)?.title ?? scope.topic}" (${text})`;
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
  const hub = capOn<CloudAgentHub>(core, CAP_AGENT_GATEWAY, uid);
  if (!hub) throw new ApiFail(403, "forbidden", "没有云 Agent 网关");
  const svc = hub.of(uid);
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

/** 令牌看得到这个群 = 颁发账号看得到 ∩ 范围 ∩ 群没关外接; 是切点 perm.check 的 core (ctx.see), 别处经 perm.ts 的 ctxCanSee 调。 */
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
  return candidates(core, g.scope).filter((ch) => ctxCanSee(core, g, ch));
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

/** 看得到这个群的人 (#723 防泄漏): 候选是全部账号 (有账号表时), 否则主人, 成员与群所在工作区的成员; 逐个按 issuerSees 现算。 */
function audience(core: Core, channel: string): string[] {
  const p = core.projects.projectOf(channel);
  const ws = p ? core.projects.project(p)?.workspace : undefined;
  const all = core.users.list?.().map((u) => u.id) ?? [core.users.ownerId(), ...core.rooms.members(channel).map((m) => m.member), ...(ws ? core.projects.workspaceMembers(ws).map((m) => m.member) : [])];
  return [...new Set(all)].filter((u) => issuerSees(core, u, channel));
}

/** 切点 agent.read.guard 的 core (#723): 单群令牌原样放行; 每个任务群 t 都要满足 t = 目标群, 或目标群没关 "范围 Agent 读本群" 且看得到 t 的人都看得到目标群; 没有任务群 (私下任务) 只拦关了读本群的。 */
export function readGuardCore(core: Core, x: { grant: CtxGrant; tasks: string[]; rooms: string[] }): { rooms: string[]; denied: { room: string; reason: string }[] } {
  if (x.grant.scope.kind === "room") return { rooms: x.rooms, denied: [] };
  const title = (ch: string) => core.chats.chat(ch)?.title || ch;
  const seers = new Map(x.tasks.map((t) => [t, audience(core, t)]));
  const rooms: string[] = [];
  const denied: { room: string; reason: string }[] = [];
  for (const room of x.rooms) {
    const off = core.chats.chat(room)?.scopeRead === false;
    const why = !x.tasks.length ? (off ? ERR_SCOPE_READ_OFF : "") : (x.tasks.map((t) => (t === room ? "" : off ? ERR_SCOPE_READ_OFF : seers.get(t)!.every((u) => issuerSees(core, u, room)) ? "" : scopeLeak(title(t), title(room)))).find(Boolean) ?? "");
    if (why) denied.push({ room, reason: why });
    else rooms.push(room);
  }
  return { rooms, denied };
}

/** 读防护的结果与任务群无关: 单群令牌, 且 agent.read.guard 此刻只有 core (上面 readGuardCore 原样放行单群令牌)。 */
export const guardIgnoresTasks = (core: Core, grant: CtxGrant): boolean => grant.scope.kind === "room" && aop.bare(core, "agent.read.guard", { grant, tasks: [], rooms: [] });

const SCOPE_PREFIX: Record<Exclude<CtxScope["kind"], "room">, string> = { workspace: "w:", project: "j:", domain: "d:" };
const SCOPE_ID_MAX = 64;
const badScope = () => new ApiFail(400, "bad_request", ERR_CTX_SCOPE);

/** 请求里的范围 (颁发与在线改范围共用, #1212): 只认形状, 看不看得到由 issuerSeesScope 判。 */
export function scopeArg(v: unknown): CtxScope {
  const s = (typeof v === "object" && v !== null ? v : {}) as Record<string, unknown>;
  const kind = s.kind as CtxScope["kind"];
  if (!CTX_SCOPE_KINDS.includes(kind)) throw badScope();
  if (kind === "room") {
    if (typeof s.channel !== "string" || !s.channel || s.channel.length > SCOPE_ID_MAX) throw badScope();
    if (s.topic === undefined) return { kind, channel: s.channel };
    if (typeof s.topic !== "number" || !Number.isSafeInteger(s.topic) || s.topic <= 0) throw badScope();
    return { kind, channel: s.channel, topic: s.topic };
  }
  if (typeof s.id !== "string" || !s.id.startsWith(SCOPE_PREFIX[kind]) || s.id.length > SCOPE_ID_MAX) throw badScope();
  return { kind, id: s.id } as CtxScope;
}
