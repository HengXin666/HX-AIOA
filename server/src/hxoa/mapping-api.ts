import {
  AGENT_INIT_VERSION,
  HXOA_KIND_ADMIN,
  HXOA_PLUGIN,
  PATH_CHAT_WORKSPACE,
  PATH_CHAT_WORKSPACE_AGENT,
  PATH_CHAT_WORKSPACE_AGENT_RESET,
  PATH_CHAT_WORKSPACE_AGENT_SESSION,
  PATH_MAPPING,
  canManageProject,
  hxoaPrimaryRemote,
  hxoaWsKey,
  isHxoaId,
  parseMappingScopeKey,
  parseMappingSet,
  type ChatWorkspace,
  type CtxGrant,
  type CtxScope,
  type Mapping,
  type MappingHit,
  type MappingPlace,
  type MappingRead,
  type MappingScope,
  type WorkspaceRevoke,
  type WsBind,
  sharesBind,
  withBinds,
} from "@hx-aioa/protocol";
import { baseOf } from "../api-chats";
import { randomId } from "../auth";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN, CODE_NOT_FOUND, DELETE, ERR_FORBIDDEN, GET, POST, PUT } from "../constants";
import type { Core, Handler, ReqCtx } from "../core";
import { ROOM, route } from "../core";
import { ctxRooms, domainOf, issuerSees, issuerSeesScope } from "../ctx/access";
import { resetAgentSession, revokeGrant } from "../ctx/grant-points";
import { ApiFail, json, readJson } from "../http";
import type { PluginRoute } from "../plugins/sdk/types";
import { personOf } from "../plugins/who";
import { refreshScope } from "../repo/points";
import { readMapped, sessionRead } from "./mapping-status";
import type { HxoaHub } from "./plugin";
import { dropPush, ensurePush } from "./push";
import { HxoaDown } from "./service";

const ERR_SCOPE = "范围不对: 项目 j:..., 域 d:..., 群 r:<群 id>";
const ERR_NO_ROOM = "没有这个群";
const ERR_NOT_MINE = "这条 hxoa 接入不是你的, 或是旧版工作区令牌";
const ERR_NO_WS = "这台 hxoa 上没有这个工作区";
const ERR_NO_WORKERS = "工作区要开 workers 模式 (每个 Agent 一个工作树与分支) 才能映射";
const ERR_NO_MAPPING = "这个群没有工作区映射";
const ERR_BAD_TOK = "令牌 id 不对";
const ERR_NOT_MAPPED = "这个 Agent 不是经映射接入的, 没有会话";
const ERR_OTHER_WS = "这个 Agent 不在这个群映射的工作区里";
const NOT_FOUND = 404;
const MAPPING_ID_PREFIX = "map_";
const VIEW = "mapping.view";
const SET = "mapping.set";
const REVOKE = "workspace.agent.revoke";
const SESSION = "workspace.agent.session";

const forbidden = () => new ApiFail(403, CODE_FORBIDDEN, ERR_FORBIDDEN);
const bad = (t: string) => new ApiFail(400, CODE_BAD_REQUEST, t);
const missing = (t: string) => new ApiFail(404, CODE_NOT_FOUND, t);
const hubOf = (c: ReqCtx) => c.core.l2a.get(HXOA_PLUGIN) as HxoaHub;
const arg = (c: ReqCtx, i: number) => decodeURIComponent(c.params[i] ?? "");

/** 切点 perm.check 在映射上的动作 (设计第 4 节); 运行时落地前所有判断只经 mappingAllowed 一处。 */
export type MappingAsk = { act: typeof VIEW | typeof SET; scope: MappingScope } | { act: typeof REVOKE | typeof SESSION; owner: string; issuer?: string };

function managesProject(core: Core, uid: string, project: string | undefined): boolean {
  const p = project ? core.projects.project(project) : null;
  return !!p && canManageProject(core.projects.viewer(uid, p));
}

/** 改映射: 项目与域要项目管理员; 群要群主或群管理员 (群主只有主人一个, 子号建的群靠管理员身份管, 同改群名等群设置)。 */
function managesScope(core: Core, uid: string, s: MappingScope): boolean {
  switch (s.kind) {
    case "room":
      return uid === core.users.ownerId() ? issuerSees(core, uid, s.channel) : core.rooms.member(s.channel, uid)?.role === "admin";
    case "domain":
      return managesProject(core, uid, core.projects.domain(domainOf(s))?.project);
    case "project":
      return managesProject(core, uid, s.id);
  }
}

/** perm.check 的 core: 实现。看 = 颁发外接令牌同一套 "看得到这个范围"; 吊销, 重置会话与派活 = 映射主人或这条授权的颁发人。 */
export function mappingAllowed(core: Core, uid: string, ask: MappingAsk): boolean {
  switch (ask.act) {
    case VIEW:
      return issuerSeesScope(core, uid, ask.scope);
    case SET:
      return managesScope(core, uid, ask.scope);
    case REVOKE:
    case SESSION:
      return uid === ask.owner || (!!ask.issuer && uid === ask.issuer);
  }
}

/** 外接令牌范围在库里的位置; 工作区 (w:) 层不挂映射, 返回 null。 */
export const grantPlace = (core: Core, s: CtxScope): MappingPlace | null => (s.kind === "workspace" ? null : placeOf(core, s));

/** 范围在库里的位置, 交给继承解析; 项目与域层没有群。 */
function placeOf(core: Core, s: MappingScope): MappingPlace {
  switch (s.kind) {
    case "room": {
      const domain = core.projects.placeOf(s.channel)?.domain;
      return { project: core.projects.projectOf(s.channel) ?? "", ...(domain ? { domain } : {}), channel: s.channel };
    }
    case "domain": {
      const d = core.projects.domain(domainOf(s));
      return { project: d?.project ?? "", ...(d ? { domain: d.id } : {}), channel: "" };
    }
    case "project":
      return { project: s.id, channel: "" };
  }
}

const roomScope = (channel: string): MappingScope => ({ kind: "room", channel });
/** 群在库里的位置 (群 > 域 > 项目)。 */
export const roomPlace = (core: Core, channel: string): MappingPlace => placeOf(core, roomScope(channel));
/**
 * 外接令牌范围解析到的映射 (#1774): 群, 域, 项目按继承各解析一条; 工作区 (w:) 层自己不挂映射, 取它看得到的各群解析到的映射, 按 id 去重, 顺序按群。
 * 以前 w: 范围一律当没有映射: 接入说明按群列了工作区, 令牌却一项都没挂上。
 */
export function scopeMappings(core: Core, hub: HxoaHub, g: Pick<CtxGrant, "uid" | "scope">): Mapping[] {
  const place = grantPlace(core, g.scope);
  if (place) {
    const m = hub.mappings.resolve(place)?.mapping;
    return m ? [m] : [];
  }
  const out: Mapping[] = [];
  for (const ch of ctxRooms(core, g)) {
    const m = hub.mappings.resolve(roomPlace(core, ch))?.mapping;
    if (m && !out.some((x) => x.id === m.id)) out.push(m);
  }
  return out;
}

/** 群按继承生效的映射 (派活与进度卡用, #612 P11)。 */
export const roomMapping = (core: Core, hub: HxoaHub, channel: string): MappingHit | null => hub.mappings.resolve(placeOf(core, roomScope(channel)));

/** 只有账号本人 (主人或子号) 能调, Agent 的 key 不行; 再按动作判范围。 */
const person = (h: (c: ReqCtx, uid: string) => Promise<Response> | Response): Handler => (c) => {
  const uid = personOf(c.core, c.who);
  if (!uid) throw forbidden();
  return h(c, uid);
};

function scopeArg(c: ReqCtx): MappingScope {
  const s = parseMappingScopeKey(arg(c, 0));
  if (!s) throw bad(ERR_SCOPE);
  return s;
}

function must(core: Core, uid: string, ask: MappingAsk): void {
  if (!mappingAllowed(core, uid, ask)) throw forbidden();
}

function read(c: ReqCtx, uid: string): Response {
  const scope = scopeArg(c);
  must(c.core, uid, { act: VIEW, scope });
  const store = hubOf(c).mappings;
  return json({ mapping: store.get(scope), effective: store.resolve(placeOf(c.core, scope)) } satisfies MappingRead);
}

async function set(c: ReqCtx, uid: string): Promise<Response> {
  const scope = scopeArg(c);
  must(c.core, uid, { act: SET, scope });
  if (scope.kind === "room" && !c.core.chats.chat(scope.channel)) throw missing(ERR_NO_ROOM);
  const input = parseMappingSet(await readJson(c.req));
  if (typeof input === "string") throw bad(input);
  const hub = hubOf(c);
  const svc = hub.of(uid);
  const conns = svc.conns();
  if (!input.binds.every((b) => conns.some((r) => r.id === b.conn && r.kind === HXOA_KIND_ADMIN))) throw bad(ERR_NOT_MINE);
  const states = new Map(await Promise.all([...new Set(input.binds.map((b) => b.conn))].map(async (id) => [id, await svc.state(id)] as const)));
  // 名字, 路径与接入名 (主机) 记成快照, 注入 Agent 上下文时不用再打 hxoad
  const binds: WsBind[] = input.binds.map((b) => {
    const ws = states.get(b.conn)?.workspaces.find((w) => w.id === b.ws);
    if (!ws) throw missing(ERR_NO_WS);
    if (!ws.workers) throw bad(ERR_NO_WORKERS);
    const host = conns.find((r) => r.id === b.conn)?.name;
    const remote = hxoaPrimaryRemote(ws.remotes ?? [])?.url;
    return { ...b, name: ws.name, path: ws.path, key: hxoaWsKey(b.conn, ws), ...(host ? { host } : {}), ...(remote ? { remote } : {}) };
  });
  const old = hub.mappings.get(scope);
  if (old) hub.status.drop(old);
  const mapping = withBinds({ id: randomId(MAPPING_ID_PREFIX), scope, owner: uid, created: Date.now() }, binds);
  hub.mappings.put(mapping);
  // 推送登记失败不影响建映射: 记下状态, 照旧轮询
  for (const conn of new Set(binds.map((b) => b.conn))) await ensurePush(hub, uid, conn, c.url.origin, mapping.created, true);
  if (old) await dropPush(hub, old);
  await refreshScope(c.core, scope);
  return json({ mapping });
}

/** #700 前建的绑定没有名字, 路径与主机的快照: 用建映射人的管理令牌补一次并存下; 读不到就照旧 (名字用工作区 id)。 */
export async function withSnapshot(hub: HxoaHub, m: Mapping): Promise<Mapping> {
  if (m.binds.every((b) => b.name)) return m;
  const svc = hub.of(m.owner);
  const conns = svc.conns();
  const binds = await Promise.all(
    m.binds.map(async (b) => {
      if (b.name) return b;
      const ws = (await svc.state(b.conn).catch(() => null))?.workspaces.find((w) => w.id === b.ws);
      const host = conns.find((r) => r.id === b.conn)?.name;
      return ws ? { ...b, name: ws.name, path: ws.path, ...(host ? { host } : {}) } : b;
    }),
  );
  const out = withBinds(m, binds);
  if (binds.some((b, i) => b !== m.binds[i])) hub.mappings.put(out);
  return out;
}

async function clear(c: ReqCtx, uid: string): Promise<Response> {
  const scope = scopeArg(c);
  must(c.core, uid, { act: SET, scope });
  const hub = hubOf(c);
  const old = hub.mappings.get(scope);
  if (old) hub.status.drop(old);
  const ok = hub.mappings.clear(scope);
  if (old) await dropPush(hub, old);
  await refreshScope(c.core, scope);
  return json({ ok });
}

async function workspace(c: ReqCtx, uid: string): Promise<Response> {
  const channel = arg(c, 0);
  must(c.core, uid, { act: VIEW, scope: roomScope(channel) });
  const hub = hubOf(c);
  const hit = hub.mappings.resolve(placeOf(c.core, roomScope(channel)));
  if (!hit) return json({ mapping: null } satisfies ChatWorkspace);
  const m = hit.mapping;
  const status = await hub.status.get(m, () => readMapped(hub, m, c.url.origin, Date.now(), (g) => c.core.ctx.store.grant(g)?.product));
  // 建映射的人退出项目或被移出群: 映射照用, 界面提示管理员删掉或改成自己的 (设计第 4 节)
  const gone = !mappingAllowed(c.core, m.owner, { act: VIEW, scope: m.scope });
  return json({ ...hit, status, ...(gone ? { ownerGone: true } : {}) } satisfies ChatWorkspace);
}

/** 吊销一个 Agent: 先删 hxoa 连接令牌 (之后它调 hxoa 得 401), 再删关联的外接令牌; hxoad 离线时外接令牌照删, 连接令牌等在线补删。 */
async function revoke(c: ReqCtx, uid: string): Promise<Response> {
  const channel = arg(c, 0);
  const tok = arg(c, 1);
  if (!isHxoaId(tok)) throw bad(ERR_BAD_TOK);
  must(c.core, uid, { act: VIEW, scope: roomScope(channel) });
  const hub = hubOf(c);
  const hit = hub.mappings.resolve(placeOf(c.core, roomScope(channel)));
  if (!hit) throw missing(ERR_NO_MAPPING);
  const m = hit.mapping;
  const conn = await connOfTok(c, hub, m, tok);
  const link = conn ? hub.mappings.linkOf(conn, tok) : null;
  const grant = link ? c.core.ctx.store.grant(link.grant) : null;
  if (grant && !sameWorkspace(c.core, hub, m, grant)) throw missing(ERR_OTHER_WS);
  must(c.core, uid, { act: REVOKE, owner: m.owner, ...(grant ? { issuer: grant.uid } : {}) });
  // 经映射接入的走吊销切点 (外接令牌与每个绑定的连接令牌一起收回, #612 P7); 主人本机直接连的只删连接令牌
  const pending = grant ? !!(await revokeGrant(c.core, grant, "workspace")).pending : conn ? await dropToken(hub, m, conn, tok) : false;
  if (link && !grant) hub.mappings.unlink(link.grant);
  hub.status.drop(m);
  return json({ ok: true, pending } satisfies WorkspaceRevoke);
}

/** 令牌在映射的哪条接入上: 经映射颁发的看关联, 别的 (主人本机直接连的) 看状态里那一行; 都找不到为 null。 */
async function connOfTok(c: ReqCtx, hub: HxoaHub, m: Mapping, tok: string): Promise<string | null> {
  const linked = m.binds.find((b) => hub.mappings.linkOf(b.conn, tok));
  if (linked || m.binds.length === 1) return (linked ?? m.binds[0]!).conn;
  const status = await hub.status.get(m, () => readMapped(hub, m, c.url.origin, Date.now()));
  return status.agents.find((a) => a.tok === tok)?.conn ?? null;
}

/** 授权范围现在解析到的映射要和这个群的有同一个工作区, 否则别处的 Agent 能经这个群被读会话, 重置与吊销。 */
export function sameWorkspace(core: Core, hub: HxoaHub, m: Mapping, grant: CtxGrant): boolean {
  const place = grantPlace(core, grant.scope);
  const g = place ? hub.mappings.resolve(place)?.mapping : undefined;
  return !!g && sharesBind(g, m);
}

/** 群工作区里经映射接入的某个 Agent 与它的外接令牌; 看得到这个群才行。 */
function mappedAgent(c: ReqCtx, uid: string) {
  const channel = arg(c, 0);
  const tok = arg(c, 1);
  if (!isHxoaId(tok)) throw bad(ERR_BAD_TOK);
  must(c.core, uid, { act: VIEW, scope: roomScope(channel) });
  const hub = hubOf(c);
  const hit = hub.mappings.resolve(placeOf(c.core, roomScope(channel)));
  if (!hit) throw missing(ERR_NO_MAPPING);
  const link = hit.mapping.binds.map((b) => hub.mappings.linkOf(b.conn, tok)).find((l) => l) ?? null;
  const grant = link ? c.core.ctx.store.grant(link.grant) : null;
  if (!grant) throw missing(ERR_NOT_MAPPED);
  if (!sameWorkspace(c.core, hub, hit.mapping, grant)) throw missing(ERR_OTHER_WS);
  return { hub, owner: hit.mapping.owner, grant };
}

function session(c: ReqCtx, uid: string): Response {
  const a = mappedAgent(c, uid);
  return json(sessionRead(a.hub.mappings, a.grant, AGENT_INIT_VERSION));
}

/** 重置会话 (切点 agent.session.reset): 新开一轮并重发初始化提示, 旧对话保留。 */
async function resetOne(c: ReqCtx, uid: string): Promise<Response> {
  const a = mappedAgent(c, uid);
  must(c.core, uid, { act: SESSION, owner: a.owner, issuer: a.grant.uid });
  return json(await resetAgentSession(c.core, { grant: a.grant, by: uid, base: baseOf(c.url) }));
}

/** 删连接令牌; hxoad 离线返回 true 并记进待删, 等它在线补删。 */
async function dropToken(hub: HxoaHub, m: Mapping, conn: string, tok: string): Promise<boolean> {
  try {
    await hub.of(m.owner).deleteToken(conn, tok);
  } catch (e) {
    if (e instanceof HxoaDown) {
      hub.mappings.markUnrevoked(conn, tok, m.owner);
      return true;
    }
    if (!(e instanceof ApiFail && e.status === NOT_FOUND)) throw e;
  }
  return false;
}

// 只有建映射要用自己的 hxoa 接入, 走账号门控; 看, 删映射与吊销用的是建映射那个人的, 调用者不必自己启用, 由 mappingAllowed 判
export const MAPPING_ROUTES: PluginRoute[] = [
  { ...route(GET, PATH_MAPPING, ROOM, person(read)), gate: "none" },
  route(PUT, PATH_MAPPING, ROOM, person(set)),
  { ...route(DELETE, PATH_MAPPING, ROOM, person(clear)), gate: "none" },
  { ...route(GET, PATH_CHAT_WORKSPACE, ROOM, person(workspace)), gate: "none" },
  { ...route(DELETE, PATH_CHAT_WORKSPACE_AGENT, ROOM, person(revoke)), gate: "none" },
  { ...route(GET, PATH_CHAT_WORKSPACE_AGENT_SESSION, ROOM, person(session)), gate: "none" },
  { ...route(POST, PATH_CHAT_WORKSPACE_AGENT_RESET, ROOM, person(resetOne)), gate: "none" },
];
