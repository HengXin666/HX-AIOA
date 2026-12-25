// 唤醒量具的 Worker 入口 (#1401): 真 Hub 套计量, 多一个只读 init 计数的 RPC 和测试用的播种与直连 SQL
import { HUB_NAME } from "../src/constants";
import { Hub } from "../src/hub";
import { HxoaWatcher } from "../src/hxoa/watcher";
import { meterHub, type SqlMeterRow } from "../src/sql-meter";

meterHub(Hub);
// 标记表, 账本与 ev / mail 不批量播种: 播了会改变迁移判断, ev 与 mail 单独按条数播
const SKIP = /^(_cf_|sqlite_|schema_ver$|ev_meta$|mail_conf$|ctx_mark$|hxoa_flag$|plugin_flag$|pdata_at_v$|ev$|mail$|mail_facet$)/;
const JSON_COL = /^(body|v|data|json|value|spec|conf|state)$/;

type Snap = { snapshot(): SqlMeterRow[] };
type Raw = { ctx: DurableObjectState };

export class ProbeHub extends Hub {
  /** 本实例到现在记在 init 入口下的语句 (还没有别的入口进来过)。 */
  probe(): SqlMeterRow[] {
    return (this.meter as unknown as Snap).snapshot().filter((r) => r.entry === "init");
  }

  /** 绕过计量与缓存直接执行, 模拟别的版本或手工改库。 */
  raw(q: string): unknown[] {
    return (this as unknown as Raw).ctx.storage.sql.exec(q).toArray();
  }

  /** 每张业务表播 k 行, ev 播 evN 条 (前 mailN 条是邮件群的信)。 */
  seed(k: number, evN: number, mailN: number, mailGrp: string): Record<string, string> {
    const s = (this as unknown as Raw).ctx.storage.sql;
    const tabs = s.exec<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'").toArray().map((r) => r.name).filter((n) => !SKIP.test(n));
    const bad: Record<string, string> = {};
    for (const t of tabs) {
      const cols = s.exec<{ name: string; type: string }>(`SELECT name, type FROM pragma_table_info('${t}')`).toArray();
      const sql = `INSERT INTO ${t} (${cols.map((c) => c.name).join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`;
      for (let i = 0; i < k; i++) {
        try {
          s.exec(sql, ...cols.map((c) => (/INT/i.test(c.type) ? i : JSON_COL.test(c.name) ? "{}" : `x${i}`)));
        } catch (e) {
          bad[t] = String(e).slice(0, 80);
          break;
        }
      }
    }
    for (let i = 0; i < evN; i++) {
      const grp = i < mailN ? mailGrp : `g${i % 7}`;
      const body = JSON.stringify({ id: `e${i}`, ts: i, kind: "event", channel: grp, source: { id: "s", name: "s" }, data: { text: "x" } });
      s.exec("INSERT INTO ev (id, ts, kind, body, grp) VALUES (?, ?, ?, ?, ?)", `e${i}`, i, i % 50 ? "event" : "metric", body, grp);
      if (i < mailN) s.exec("INSERT INTO mail (ev, ts, account, vendor, frm, subj, cat) VALUES (?, ?, ?, ?, ?, ?, ?)", `e${i}`, i, `a${i % 3}`, `v${i % 9}`, `f${i % 20}`, "s", `c${i % 5}`);
    }
    return bad;
  }
}

export { HxoaWatcher };

export default {
  async fetch(req: Request, env: { HUB: DurableObjectNamespace<ProbeHub> }): Promise<Response> {
    const u = new URL(req.url);
    const hub = env.HUB.get(env.HUB.idFromName(u.searchParams.get("hub") || HUB_NAME));
    const p = (k: string) => u.searchParams.get(k) ?? "";
    if (u.pathname === "/raw") return Response.json(await hub.raw(p("q")));
    if (u.pathname === "/seed") return Response.json(await hub.seed(+p("k"), +p("ev"), +p("mail"), p("grp")));
    return Response.json(await hub.probe());
  },
};
