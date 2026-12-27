// 唤醒量具的 Worker 入口 (#1401): 真 Hub 套计量, 多一个只读 init 计数的 RPC 和测试用的播种与直连 SQL
import { snapshotOf } from "../src/sql-meter-tape";
import { HUB_NAME } from "../src/constants";
import { Hub } from "../src/hub";
import { HxoaWatcher } from "../src/hxoa/watcher";
import { meterHub, type SqlMeterRow } from "../src/sql-meter";
import { settleHub } from "../src/hub-settle";
import type { Env } from "../src/env";
import type { MailInput } from "@hx-aioa/protocol";

settleHub(Hub);
meterHub(Hub);
// 标记表, 账本与 ev / mail 不批量播种: 播了会改变迁移判断, ev 与 mail 单独按条数播
const SKIP = /^(_cf_|sqlite_|schema_ver$|ev_meta$|mail_conf$|ctx_mark$|p_hengxin666_hxoa_flag$|plugin_flag$|pdata_at_v$|ev$|mail$|mail_facet$)/;
const JSON_COL = /^(body|v|data|json|value|spec|conf|state)$/;

// 计量私有累计摊成语句行 (#1749 起 snapshot 挪到 sql-meter-tape 的 snapshotOf)
type Snap = { acc: Parameters<typeof snapshotOf>[0] };
const snapOf = (m: unknown): SqlMeterRow[] => snapshotOf((m as Snap).acc);
type Raw = { ctx: DurableObjectState };
export type D1Stat = { sql: string; read: number; written: number };

/** D1 绑定套一层: 记下每条语句的 meta.rows_read / rows_written (CF 计费口径)。 */
function meteredD1(db: D1Database, log: D1Stat[]): D1Database {
  const note = (sql: string, r: D1Result) => (log.push({ sql, read: r.meta?.rows_read ?? 0, written: r.meta?.rows_written ?? 0 }), r);
  const wrap = (st: D1PreparedStatement, sql: string): D1PreparedStatement =>
    ({
      raw: st,
      bind: (...a: unknown[]) => wrap(st.bind(...a), sql),
      all: async () => note(sql, await st.all()),
      run: async () => note(sql, await st.run()),
      first: (c?: string) => st.first(c as never),
    }) as unknown as D1PreparedStatement;
  return {
    prepare: (sql: string) => wrap(db.prepare(sql), sql),
    batch: async (list: D1PreparedStatement[]) => {
      const out = await db.batch(list.map((s) => (s as unknown as { raw: D1PreparedStatement }).raw));
      out.forEach((r, i) => note(`batch[${i}]`, r));
      return out;
    },
  } as unknown as D1Database;
}

export class ProbeHub extends Hub {
  private d1Log: D1Stat[] = [];

  constructor(ctx: DurableObjectState, env: Env) {
    const log: D1Stat[] = [];
    super(ctx, env.TEMP_MAIL_DB ? { ...env, TEMP_MAIL_DB: meteredD1(env.TEMP_MAIL_DB, log) } : env);
    this.d1Log = log;
  }

  /** 收一封信, 返回这一封在 Hub (mailIn 入口) 与 D1 上各读写多少行。 */
  async mailProbe(input: MailInput): Promise<{ id: string; hub: SqlMeterRow[]; d1: D1Stat[] }> {
    // 入口跑完 (leave) 计数就并进当天那份并清空: 在 leave 前取一次, 与进来前相减
    const meter = this.meter as unknown as Snap & { leave: (now?: number) => Promise<void> };
    const snap = () => snapOf(meter).filter((r) => r.entry === "rpc mailIn");
    const before = new Map(snap().map((r) => [r.stmt, r]));
    let rows: SqlMeterRow[] = [];
    const leave = meter.leave.bind(meter);
    meter.leave = (now?: number) => ((rows = snap()), (meter.leave = leave), leave(now));
    this.d1Log.length = 0;
    const { id } = await this.mailIn(input);
    // 切面里的 D1 写在 mailIn 返回前都已等完
    const hub = rows.map((r) => {
      const b = before.get(r.stmt);
      return { ...r, n: r.n - (b?.n ?? 0), r: r.r - (b?.r ?? 0), w: r.w - (b?.w ?? 0) };
    }).filter((r) => r.n > 0);
    return { id, hub, d1: [...this.d1Log] };
  }

  /** 本实例到现在记在 init 入口下的语句 (还没有别的入口进来过)。 */
  probe(): SqlMeterRow[] {
    return snapOf(this.meter).filter((r) => r.entry === "init");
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
    // 邮件索引已搬到 D1 (#1408): 只有旧库 (手工建了 mail 表) 才播
    const hasMail = s.exec("SELECT 1 FROM pragma_table_info('mail')").toArray().length > 0;
    for (let i = 0; i < evN; i++) {
      const grp = i < mailN ? mailGrp : `g${i % 7}`;
      const body = JSON.stringify({ id: `e${i}`, ts: i, kind: "event", channel: grp, source: { id: "s", name: "s" }, data: { text: "x" } });
      s.exec("INSERT INTO ev (id, ts, kind, body, grp) VALUES (?, ?, ?, ?, ?)", `e${i}`, i, i % 50 ? "event" : "metric", body, grp);
      if (i < mailN && hasMail) s.exec("INSERT INTO mail (ev, ts, account, vendor, frm, subj, cat) VALUES (?, ?, ?, ?, ?, ?, ?)", `e${i}`, i, `a${i % 3}`, `v${i % 9}`, `f${i % 20}`, "s", `c${i % 5}`);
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
    if (u.pathname === "/mail") return Response.json(await hub.mailProbe(JSON.parse(p("input")) as MailInput));
    // 主人身份过真接口 (#1460): /api/... 原样转给 Hub, 带母号凭证
    if (u.pathname.startsWith("/api/")) return hub.fetch(new Request(`https://lab${u.pathname}${u.search}`, { method: req.method, headers: { Authorization: "Bearer wake-lab", "Content-Type": "application/json" }, body: req.method === "GET" ? undefined : await req.text() }));
    if (u.pathname === "/seed") return Response.json(await hub.seed(+p("k"), +p("ev"), +p("mail"), p("grp")));
    return Response.json(await hub.probe());
  },
};
