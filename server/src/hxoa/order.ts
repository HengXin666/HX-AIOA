import { HXOA_KIND_ADMIN, HXOA_PLUGIN, PATH_HXOA_ORDER, hxoaRank, parseHxoaOrder, type HxoaOrderRead } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN, ERR_FORBIDDEN, GET, PUT } from "../constants";
import { type Handler, ROOM, type Route, route } from "../core";
import { ApiFail, fail, json, readJson } from "../http";
import { personOf } from "../plugins/who";
import type { HxoaHub } from "./plugin";

type Machine = { id: string; name: string };
const NOT_MINE = "conns 里有不是你的 hxoa 接入";

/** 全局机器顺序 (#749): 每个账号一行, 存接入 id 列表; 不设时按接入添加先后 (主人最早接的是本机), 不提供按工作区覆盖。 */
export class HxoaOrderStore {
  constructor(private readonly sql: SqlStorage) {
    sql.exec("CREATE TABLE IF NOT EXISTS hxoa_order (u TEXT PRIMARY KEY, conns TEXT NOT NULL)");
  }

  /** 账号能管工作区的接入 (管理令牌), 按添加先后。 */
  machines(uid: string): Machine[] {
    return this.sql.exec<Machine>("SELECT id, name FROM hxoa_conn WHERE u = ? AND kind = ? ORDER BY at", uid, HXOA_KIND_ADMIN).toArray();
  }

  private saved(uid: string): string[] {
    const row = this.sql.exec<{ conns: string }>("SELECT conns FROM hxoa_order WHERE u = ?", uid).toArray()[0];
    const v: unknown = row ? JSON.parse(row.conns) : [];
    return Array.isArray(v) ? v.filter((c): c is string => typeof c === "string") : [];
  }

  /** 生效的顺序, 接入 id 在前的优先。 */
  rank(uid: string): Machine[] {
    const all = this.machines(uid);
    return hxoaRank(this.saved(uid), all.map((m) => m.id)).map((id) => all.find((m) => m.id === id)!);
  }

  read(uid: string): HxoaOrderRead {
    const machines = this.rank(uid);
    return { conns: machines.map((m) => m.id), machines };
  }

  set(uid: string, conns: string[]): HxoaOrderRead {
    const mine = new Set(this.machines(uid).map((m) => m.id));
    if (!conns.every((c) => mine.has(c))) throw new ApiFail(400, CODE_BAD_REQUEST, NOT_MINE);
    this.sql.exec("INSERT INTO hxoa_order (u, conns) VALUES (?, ?) ON CONFLICT (u) DO UPDATE SET conns = excluded.conns", uid, JSON.stringify(conns));
    return this.read(uid);
  }

  purge(uid: string): number {
    return this.sql.exec("DELETE FROM hxoa_order WHERE u = ?", uid).rowsWritten;
  }
}

const hubOf = (c: Parameters<Handler>[0]) => c.core.l2a.get(HXOA_PLUGIN) as HxoaHub;
// 同 hxoa 接入的管理接口: 只有账号本人能设, Agent 的 key 不行
const mine = (h: (c: Parameters<Handler>[0], uid: string) => Promise<Response>): Handler => (c) => {
  const uid = personOf(c.core, c.who);
  return uid ? h(c, uid) : fail(403, ERR_FORBIDDEN, CODE_FORBIDDEN);
};

export const ORDER_ROUTES: Route[] = [
  route(GET, PATH_HXOA_ORDER, ROOM, mine(async (c, uid) => json(hubOf(c).order.read(uid)))),
  route(
    PUT,
    PATH_HXOA_ORDER,
    ROOM,
    mine(async (c, uid) => {
      const input = parseHxoaOrder(await readJson(c.req));
      if (typeof input === "string") return fail(400, input);
      return json(hubOf(c).order.set(uid, input.conns));
    }),
  ),
];
