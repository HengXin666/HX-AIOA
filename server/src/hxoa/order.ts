import { HXOA_KIND_ADMIN, HXOA_PLUGIN, PATH_HXOA_ORDER, hxoaRank, isHxoaId, parseHxoaOrder, type HxoaOrderRead, type ViewNode, type ViewReply, type ViewRow, type ViewScalar } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN, ERR_FORBIDDEN, GET, PUT } from "../constants";
import { type Handler, ROOM, type Route, route } from "../core";
import { ApiFail, fail, json, readJson } from "../http";
import { ui } from "../plugins/sdk/view";
import { personOf } from "../plugins/who";
import type { HxoaHub } from "./plugin";
import { adoptLegacy, HT } from "./tables";

type Machine = { id: string; name: string };
const NOT_MINE = "conns 里有不是你的 hxoa 接入";

/** 全局机器顺序 (#749): 每个账号一行, 存接入 id 列表; 不设时按接入添加先后 (主人最早接的是本机), 不提供按工作区覆盖。 */
export class HxoaOrderStore {
  constructor(private readonly sql: SqlStorage) {
    adoptLegacy(sql, "order");
    sql.exec(`CREATE TABLE IF NOT EXISTS ${HT.order} (u TEXT PRIMARY KEY, conns TEXT NOT NULL)`);
  }

  /** 账号能管工作区的接入 (管理令牌), 按添加先后。 */
  machines(uid: string): Machine[] {
    return this.sql.exec<Machine>(`SELECT id, name FROM ${HT.conn} WHERE u = ? AND kind = ? ORDER BY at`, uid, HXOA_KIND_ADMIN).toArray();
  }

  private saved(uid: string): string[] {
    const row = this.sql.exec<{ conns: string }>(`SELECT conns FROM ${HT.order} WHERE u = ?`, uid).toArray()[0];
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
    this.sql.exec(`INSERT INTO ${HT.order} (u, conns) VALUES (?, ?) ON CONFLICT (u) DO UPDATE SET conns = excluded.conns`, uid, JSON.stringify(conns));
    return this.read(uid);
  }

  purge(uid: string): number {
    return this.sql.exec(`DELETE FROM ${HT.order} WHERE u = ?`, uid).rowsWritten;
  }
}

// hxoa 页 (插件 views) 的机器顺序一段 (#749 切片 2): 只有全局一份, 上移 / 下移即存; 两端照 views 画, 不手写
export const ORDER_MOVE = "orderMove";
const ORDER_TITLE = "机器顺序";
const ORDER_NOTE = "同一个仓库在几台机器上时, Agent 连在线的里最靠前的那台, 靠前的不在线就回落下一台。全局一份, 不按工作区单设。";
const NAMES_JOIN = " > ";

/** 两台及以上才出: 每台一行, 第几优先, 上移 / 下移常显 (pin 行, 至多 3 个)。 */
export function orderSection(machines: readonly Machine[]): ViewNode[] {
  if (machines.length < 2) return [];
  const rows: ViewRow[] = machines.map((m, i) => ({
    id: `o:${m.id}`,
    title: m.name,
    value: `第 ${i + 1} 优先`,
    pin: true,
    actions: [
      ...(i > 0 ? [ui.action(ORDER_MOVE, "上移", { args: { conn: m.id, by: -1 }, icon: "arrow-up" })] : []),
      ...(i < machines.length - 1 ? [ui.action(ORDER_MOVE, "下移", { args: { conn: m.id, by: 1 }, icon: "arrow-down" })] : []),
    ],
  }));
  return [ui.section(ORDER_TITLE, [ui.text(ORDER_NOTE, { tone: "muted", size: "s" }), ui.list(rows)], { summary: machines.map((m) => m.name).join(NAMES_JOIN) })];
}

/** 上移 / 下移一台并存下整份顺序; 不是机器顺序的动作返回 null, 交给 hxoa 页的其余动作。 */
export function actOrder(store: HxoaOrderStore, uid: string, call: string, a: Record<string, ViewScalar>): ViewReply | null {
  if (call !== ORDER_MOVE) return null;
  const conn = typeof a.conn === "string" && isHxoaId(a.conn) ? a.conn : "";
  const ids = store.rank(uid).map((m) => m.id);
  const i = ids.indexOf(conn);
  const j = i + (a.by === -1 ? -1 : 1);
  if (i < 0 || j < 0 || j >= ids.length) throw new ApiFail(400, CODE_BAD_REQUEST, "这台不能再移了");
  [ids[i], ids[j]] = [ids[j]!, ids[i]!];
  const names = store.set(uid, ids).machines.map((m) => m.name);
  return { toast: `机器顺序: ${names.join(NAMES_JOIN)}` };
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
