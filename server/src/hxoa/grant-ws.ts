import { AGENT_KIND_CAPS, HXOA_PLUGIN, PATH_HXOA_AGENT_WS, PATH_HXOA_GRANT_WS, parseHxoaAgentWsPut, type CtxGrant, type HxoaAgentWsItem, type HxoaAgentWsRead, type HxoaGrantWs, type WsBind } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN, CODE_NOT_FOUND, ERR_FORBIDDEN, GET, PUT } from "../constants";
import { type Core, type Handler, ROOM, type ReqCtx, type Route, route } from "../core";
import { ApiFail, json, readJson } from "../http";
import { stable } from "../schema-ver";
import { personOf } from "../plugins/who";
import { say } from "../prompts/book";
import { logicalOf, mappedKeys, reclaim } from "./logical";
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
    // ctx/me 每次要读三遍 (#22727): 只有本 DO 写这张表, 按稳定结果读, 勾选或收回才作废
    return stable<Row>(this.sql, HT.grantWs, `SELECT grant, key, conn, ws, name, host, path, u FROM ${HT.grantWs} WHERE grant = ? ORDER BY ord`, grant);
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
    this.onWrite?.(grant);
    this.sql.exec(`DELETE FROM ${HT.grantWs} WHERE grant = ?`, grant);
    items.forEach((w, i) => this.sql.exec(`INSERT INTO ${HT.grantWs} (grant, key, conn, ws, name, host, path, u, ord) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, grant, w.key, w.conn, w.ws, w.name, w.host, w.path, uid, i));
  }

  /** 指向某个工作区的直授全部去掉 (#1327 drop 清理), 回去掉几行。 */
  dropWs(conn: string, ws: string): number {
    this.onWrite?.();
    return this.sql.exec(`DELETE FROM ${HT.grantWs} WHERE conn = ? AND ws = ?`, conn, ws).rowsWritten;
  }

  drop(grant: string): void {
    this.onWrite?.(grant);
    this.sql.exec(`DELETE FROM ${HT.grantWs} WHERE grant = ?`, grant);
  }

  purge(uid: string): number {
    this.onWrite?.();
    return this.sql.exec(`DELETE FROM ${HT.grantWs} WHERE u = ?`, uid).rowsWritten;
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
