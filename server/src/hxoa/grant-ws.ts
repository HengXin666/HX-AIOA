import { AGENT_KIND_CAPS, HXOA_PLUGIN, PATH_HXOA_AGENT_WS, PATH_HXOA_GRANT_WS, parseHxoaAgentWsPut, type CtxGrant, type CtxWsGrantReq, type CtxWsGranted, type HxoaAgentWsItem, type HxoaAgentWsRead, type HxoaGrantWs, type WsBind } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_CONFLICT, CODE_FORBIDDEN, CODE_NOT_FOUND, ERR_FORBIDDEN, GET, PUT } from "../constants";
import type { GrantAdvices } from "../ctx/grant-points";
import { type Core, type Handler, ROOM, type ReqCtx, type Route, route } from "../core";
import { ApiFail, json, readJson } from "../http";
import { stableBy, unstableBy } from "../schema-ver";
import { personOf } from "../plugins/who";
import { say } from "../prompts/book";
import { grantPicks, logicalOf, mappedKeys, reclaim } from "./logical";
import type { HxoaHub } from "./plugin";
import { adoptLegacy, HT } from "./tables";

const ERR_GONE = "这个工作区现在一台机器都没读到, 等它上线再勾";
const ERR_NO_GRANT = "外接令牌不存在";
const GUIDE = "agent-workspaces-guide";
const GUIDE_LINE = (w: HxoaAgentWsItem) => `- ${w.name}${w.remote ? ` (${w.remote})` : ""}`;

type Row = HxoaGrantWs & { grant: string; u: string };

/** 按 Agent 单独授权 (#749 切片 2): 一把外接令牌直授的逻辑工作区, 主键 (外接令牌, 远端键), 记勾选人 (机器主人) 与那时挑中那台的快照。 */
export class GrantWsStore {
  constructor(private readonly sql: SqlStorage) {
    adoptLegacy(sql, "grant_ws");
    sql.exec(`CREATE TABLE IF NOT EXISTS ${HT.grantWs} (grant TEXT NOT NULL, key TEXT NOT NULL, conn TEXT NOT NULL, ws TEXT NOT NULL, name TEXT NOT NULL, host TEXT NOT NULL, path TEXT NOT NULL, u TEXT NOT NULL, ord INTEGER NOT NULL, PRIMARY KEY (grant, key)) WITHOUT ROWID`);
  }

  rows(grant: string): Row[] {
    // ctx/me 每次要读三遍 (#22727): 只有本 DO 写这张表, 按稳定结果读;
    // #1886: 按外接令牌记, 勾选或收回只作废那一把 (原来表上任何一把的写都作废全部令牌, 下一次各自整份重读)
    return stableBy<Row>(this.sql, HT.grantWs, grant, `SELECT grant, key, conn, ws, name, host, path, u FROM ${HT.grantWs} WHERE grant = ? ORDER BY ord`, grant);
  }

  /** 直授的换成映射绑定的形状 (带远端键), 交给 agent.workspaces 的并集。 */
  binds(grant: string): { owner: string; bind: WsBind & { key: string } }[] {
    return this.rows(grant).map((r) => ({ owner: r.u, bind: { conn: r.conn, ws: r.ws, key: r.key, name: r.name, host: r.host, path: r.path } }));
  }

  /** 这个绑定由 uid 本人直授给了这把外接令牌 (#1316 #1327 #1383): 记在别人名下的不算; 远端键相同, 或同接入同工作区; 只有它能拿到登录。 */
  has(grant: string, uid: string, b: { conn: string; ws: string; key?: string }): boolean {
    return this.rows(grant).some((r) => r.u === uid && ((!!b.key && r.key === b.key) || (r.conn === b.conn && r.ws === b.ws)));
  }

  /** 有直授的外接令牌 (唤醒扫已暴露令牌时跳过它们, 交给清单按键判)。 */
  grants(): Set<string> {
    return new Set(this.sql.exec<{ grant: string }>(`SELECT DISTINCT grant FROM ${HT.grantWs}`).toArray().map((r) => r.grant));
  }

  // ctx/me 取自直授工作区 (群议题 #22727): 写了就告诉读副本作废, 带 grant 只作废那一把
  onWrite?: (grant?: string) => void;

  set(grant: string, uid: string, items: HxoaGrantWs[]): void {
    // 同样的直授再写一遍不算变 (#1794): 不写库也不让副本作废 ctx/me
    const cur = this.rows(grant);
    const same = cur.length === items.length && cur.every((r, i) => { const w = items[i]!; return r.u === uid && r.key === w.key && r.conn === w.conn && r.ws === w.ws && r.name === w.name && r.host === w.host && r.path === w.path; });
    if (same) return;
    this.onWrite?.(grant);
    this.sql.exec(`DELETE FROM ${HT.grantWs} WHERE grant = ?`, grant);
    items.forEach((w, i) => this.sql.exec(`INSERT INTO ${HT.grantWs} (grant, key, conn, ws, name, host, path, u, ord) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, grant, w.key, w.conn, w.ws, w.name, w.host, w.path, uid, i));
    unstableBy(this.sql, HT.grantWs, grant);
  }

  /** 换令牌 (#1899): from 的直授行并进 to (同远端键或同接入同工作区的不重复, 勾选人照旧, 接在 to 原有的后面), 再删 from 的行; 回搬过去的远端键。 */
  carry(from: string, to: string): string[] {
    const src = this.rows(from);
    if (!src.length) return [];
    const cur = this.rows(to);
    const add = src.filter((r, i) => !cur.some((c) => c.key === r.key || (c.conn === r.conn && c.ws === r.ws)) && src.findIndex((x) => x.key === r.key) === i);
    if (add.length) {
      this.onWrite?.(to);
      add.forEach((w, i) => this.sql.exec(`INSERT INTO ${HT.grantWs} (grant, key, conn, ws, name, host, path, u, ord) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, to, w.key, w.conn, w.ws, w.name, w.host, w.path, w.u, cur.length + i));
      unstableBy(this.sql, HT.grantWs, to);
    }
    this.drop(from);
    return add.map((w) => w.key);
  }

  /** 指向某个工作区的直授全部去掉 (#1327 drop 清理), 回去掉几行。 */
  dropWs(conn: string, ws: string): number {
    // 只让真被删了直授的那几把作废 ctx/me (#1794)
    const hit = this.sql.exec<{ grant: string }>(`DELETE FROM ${HT.grantWs} WHERE conn = ? AND ws = ? RETURNING grant`, conn, ws).toArray();
    for (const g of new Set(hit.map((r) => r.grant))) (this.onWrite?.(g), unstableBy(this.sql, HT.grantWs, g));
    return hit.length;
  }

  drop(grant: string): void {
    if (this.sql.exec(`DELETE FROM ${HT.grantWs} WHERE grant = ?`, grant).rowsWritten > 0) (this.onWrite?.(grant), unstableBy(this.sql, HT.grantWs, grant));
  }

  purge(uid: string): number {
    const n = this.sql.exec(`DELETE FROM ${HT.grantWs} WHERE u = ?`, uid).rowsWritten;
    if (n > 0) (this.onWrite?.(), unstableBy(this.sql, HT.grantWs));
    return n;
  }
}

const hubOf = (c: ReqCtx) => c.core.l2a.get(HXOA_PLUGIN) as HxoaHub;
const arg = (c: ReqCtx, i: number) => decodeURIComponent(c.params[i] ?? "");

/** 这个网关账号上自己颁发, 还没过期的用户触发云 Agent 外接令牌 (浮窗里的 "这个 Agent")。 */
function grantsOf(core: Core, uid: string, gateway: string, account: string): CtxGrant[] {
  const now = Date.now();
  return core.ctx.store.grants(uid).filter((g) => AGENT_KIND_CAPS[g.kind].bridged && g.expires > now && g.target?.gateway === gateway && g.target.accountId === account);
}

async function read(core: Core, hub: HxoaHub, uid: string, grants: CtxGrant[]): Promise<HxoaAgentWsRead> {
  const { machines, items } = await logicalOf(hub, uid);
  const on = new Set(grants.flatMap((g) => hub.grantWs.rows(g.id).map((r) => r.key)));
  const mapped = new Set(grants.flatMap((g) => mappedKeys(core, hub, g)));
  const seen = new Set(items.map((w) => w.key));
  // 直授了但这次一台都没读到的: 按快照补一项 (离线), 仍能取消
  const offline = grants.flatMap((g) => hub.grantWs.rows(g.id)).filter((r, i, all) => !seen.has(r.key) && all.findIndex((x) => x.key === r.key) === i);
  const workspaces: HxoaAgentWsItem[] = [
    ...items.map((w) => ({ ...w, name: w.pick.name, on: on.has(w.key), mapped: mapped.has(w.key) })),
    ...offline.map((r) => {
      const pick = { conn: r.conn, host: machines.find((m) => m.id === r.conn)?.name ?? r.host, ws: r.ws, name: r.name, path: r.path, online: false };
      return { key: r.key, name: r.name, pick, candidates: [pick], on: true, mapped: mapped.has(r.key) };
    }),
  ];
  const lines = workspaces.filter((w) => w.on || w.mapped).map(GUIDE_LINE).join("\n");
  return {
    grants: grants.map((g) => ({ id: g.id, name: g.name })),
    order: machines.map((m) => ({ id: m.id, name: m.name, online: !!m.state })),
    workspaces,
    guide: grants.length ? say(core.prompts, GUIDE, { lines }).trim() : "",
  };
}

/** 勾选的远端键换成快照: 这次读到的取机器顺序挑中那台, 没读到的沿用原来的; 都没有就拒。 */
async function snapshot(hub: HxoaHub, uid: string, grants: CtxGrant[], keys: string[]): Promise<HxoaGrantWs[]> {
  const { items } = await logicalOf(hub, uid);
  const old = grants.flatMap((g) => hub.grantWs.rows(g.id));
  return keys.map((key) => {
    const w = items.find((x) => x.key === key);
    if (w) return { key, conn: w.pick.conn, ws: w.pick.ws, name: w.pick.name, host: w.pick.host, path: w.pick.path };
    const r = old.find((x) => x.key === key);
    if (!r) throw new ApiFail(400, CODE_BAD_REQUEST, ERR_GONE);
    return { key, conn: r.conn, ws: r.ws, name: r.name, host: r.host, path: r.path };
  });
}

// 只有账号本人能调 (Agent 的 key 不行); 只动自己颁发的外接令牌, 只用自己的机器
const mine = (h: (c: ReqCtx, uid: string, grants: CtxGrant[]) => Promise<Response>): Handler => (c) => {
  const uid = personOf(c.core, c.who);
  if (!uid) throw new ApiFail(403, CODE_FORBIDDEN, ERR_FORBIDDEN);
  return h(c, uid, grantsOf(c.core, uid, arg(c, 0), arg(c, 1)));
};

// 按一把令牌 (#1692): 同改权限 (PATCH /ctx-grants/{id}) 只认颁发人本人, 别人的与过期的一律当不存在; 种类要能接工作区
const one = (h: (c: ReqCtx, uid: string, grants: CtxGrant[]) => Promise<Response>): Handler => (c) => {
  const uid = personOf(c.core, c.who);
  if (!uid) throw new ApiFail(403, CODE_FORBIDDEN, ERR_FORBIDDEN);
  const g = c.core.ctx.store.grant(arg(c, 0));
  if (!g || g.uid !== uid || g.expires <= Date.now() || !AGENT_KIND_CAPS[g.kind].workspace) throw new ApiFail(404, CODE_NOT_FOUND, ERR_NO_GRANT);
  return h(c, uid, [g]);
};

const show = async (c: ReqCtx, uid: string, grants: CtxGrant[]) => json(await read(c.core, hubOf(c), uid, grants));

async function save(c: ReqCtx, uid: string, grants: CtxGrant[]): Promise<Response> {
  const input = parseHxoaAgentWsPut(await readJson(c.req));
  if (typeof input === "string") throw new ApiFail(400, CODE_BAD_REQUEST, input);
  const hub = hubOf(c);
  const items = await snapshot(hub, uid, grants, input.keys);
  for (const g of grants) {
    hub.grantWs.set(g.id, uid, items);
    // 主人亲手勾了工作区: 这把令牌从此给登录 (同接入时选了同时接入工作区)
    if (items.length && !g.workspace) c.core.ctx.store.update({ ...g, workspace: true });
    await reclaim(c.core, hub, { ...g, workspace: g.workspace || items.length > 0 });
  }
  return json(await read(c.core, hub, uid, grants));
}

export const GRANT_WS_ROUTES: Route[] = [route(GET, PATH_HXOA_AGENT_WS, ROOM, mine(show)), route(PUT, PATH_HXOA_AGENT_WS, ROOM, mine(save)), route(GET, PATH_HXOA_GRANT_WS, ROOM, one(show)), route(PUT, PATH_HXOA_GRANT_WS, ROOM, one(save))];

const ERR_TO_NONE = (to: string) => `没有叫 ${to} 的已接入令牌 (要同一颁发人颁发, 没过期, 能接工作区, 不是你自己)`;
const ERR_TO_MANY = (to: string) => `叫 ${to} 的令牌不止一把, 改用令牌 id`;
const ERR_NOT_MINE = (w: string) => `你自己的清单里没有 ${w}; 只能转授你能用的工作区`;
const ERR_NOT_OWNER = (w: string) => `${w} 在你清单里, 但来自别人的机器 (不是颁发人的), 转授不了; 只有那台的主人能授`;
const lower = (s: string) => s.toLowerCase();

/** 转授的目标: 同颁发人, 没过期, 种类能接工作区, 不是调度方自己; 按 id 或名字, 名字要唯一。 */
function targetOf(core: Core, caller: CtxGrant, to: string): CtxGrant {
  const now = Date.now();
  const live = core.ctx.store.grants(caller.uid).filter((g) => g.id !== caller.id && g.expires > now && AGENT_KIND_CAPS[g.kind].workspace);
  const byId = live.find((g) => g.id === to);
  if (byId) return byId;
  const named = live.filter((g) => lower(g.name) === lower(to));
  if (named.length > 1) throw new ApiFail(409, CODE_CONFLICT, ERR_TO_MANY(to));
  if (!named[0]) throw new ApiFail(404, CODE_NOT_FOUND, ERR_TO_NONE(to));
  return named[0];
}

/**
 * 调度方转授 (#1726): add 的每项必须在调度方自己的清单里 (不扩权), 且那一项来自颁发人自己的机器 (别人的机器只有主人能授);
 * 归属与快照都取清单本身的来源 (#1767: 不再另读颁发人机器, 读不到 /state 或键对不上会误报 403);
 * 和那把令牌已有的直授取并集减去 drop, 写回直授表 (记在颁发人名下), 开它的工作区标记, 当场收回 drop 掉的连接令牌。重跑幂等。
 */
async function grantOn(core: Core, hub: HxoaHub, x: { grant: CtxGrant; token: string; req: CtxWsGrantReq }): Promise<CtxWsGranted> {
  const { grant: caller, req } = x;
  const target = targetOf(core, caller, req.to);
  const uid = caller.uid;
  const mine = await grantPicks(core, hub, caller);
  const old = hub.grantWs.rows(target.id);
  // 同一逻辑键可能来自几个主人: 先认颁发人那份; 按键, profile, 名字依次找
  const hits = (s: string) => {
    for (const f of [(w: (typeof mine)[number]) => w.snap.key === s, (w: (typeof mine)[number]) => w.profile === s, (w: (typeof mine)[number]) => lower(w.snap.name) === lower(s)]) {
      const got = mine.filter(f);
      if (got.length) return got.filter((w) => w.snap.key === got[0]!.snap.key);
    }
    return [];
  };
  const adds = req.add.map((s) => {
    const got = hits(s);
    if (!got.length) throw new ApiFail(400, CODE_BAD_REQUEST, ERR_NOT_MINE(s));
    const own = got.find((w) => w.owner === uid);
    if (own) return own.snap;
    const r = old.find((o) => o.key === got[0]!.snap.key);
    if (!r) throw new ApiFail(403, CODE_FORBIDDEN, ERR_NOT_OWNER(s));
    return { key: r.key, conn: r.conn, ws: r.ws, name: r.name, host: r.host, path: r.path };
  });
  const addKeys = adds.map((w) => w.key);
  const dropKeys = req.drop.flatMap((s) => old.filter((r) => r.key === s || lower(r.name) === lower(s) || hits(s).some((w) => w.snap.key === r.key)).map((r) => r.key));
  // 原有的留在原位 (再授的换上这次的快照), 新的接在后面
  const fresh = (k: string) => adds.find((w) => w.key === k);
  const kept = old.filter((r) => !dropKeys.includes(r.key)).map((r) => fresh(r.key) ?? { key: r.key, conn: r.conn, ws: r.ws, name: r.name, host: r.host, path: r.path });
  const items = [...kept, ...adds.filter((w, i) => addKeys.indexOf(w.key) === i && !kept.some((k) => k.key === w.key))];
  hub.grantWs.set(target.id, uid, items);
  const on = target.workspace || items.length > 0;
  if (on && !target.workspace) core.ctx.store.update({ ...target, workspace: true });
  await reclaim(core, hub, { ...target, workspace: on });
  const was = new Set(old.map((r) => r.key));
  return {
    to: { id: target.id, name: target.name },
    added: [...new Set(addKeys)].filter((k) => !was.has(k)),
    dropped: [...new Set(dropKeys)],
    workspaces: items.map((w) => ({ key: w.key, name: w.name })),
  };
}

export const WS_GRANT_ASPECTS: GrantAdvices<HxoaHub> = {
  // core 是 409 (没启用 hxoa), hxoa 接住就不往下走
  "agent.workspace.grant": async (hub, jp, _next, ctx) => grantOn(ctx.core(), hub, jp.input),
};
