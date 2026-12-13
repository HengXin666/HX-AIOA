import { CLOUD_AGENT_MAX_WATCHES, CLOUD_AGENT_WATCH_MAX_MS, CLOUD_AGENT_WATCH_STEPS_S, type CloudAgentWatch } from "@hx-aioa/protocol";
import { randomId } from "../auth";
import type { PluginContext } from "../plugins/sdk/types";
import { CLOUD_AGENT_QUIET_ROUTE, CLOUD_AGENT_ROUTE, notifyPluginGroup } from "./notify";
import type { CloudAgentService } from "./service";

export const TIMER_WATCH = "cloud-agent:watch";
const SEC = 1000;
const PREVIEW = 80;
const REPLY_PREVIEW = 300;
const MAX_ERRORS = 5;

// tries: 已查过几次 (决定退避间隔); errors: 连续出错几次
type Row = CloudAgentWatch & { tries: number; errors: number };

/** 正在盯的消息: 一行一条, 只在登记, 退避, 结束时写; 表第一次用到才建。桥接盯梢 (#681) 用同一张表的写法, 行形状自定。 */
export class WatchStore<R extends { id: string; next: number } = Row> {
  private ready = false;
  constructor(
    private readonly sql: SqlStorage,
    private readonly table: string,
  ) {}

  private init(): void {
    if (this.ready) return;
    this.ready = true;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS ${this.table} (id TEXT PRIMARY KEY, next INTEGER NOT NULL, body TEXT NOT NULL)`);
  }

  list(): R[] {
    this.init();
    return this.sql.exec<{ body: string }>(`SELECT body FROM ${this.table} ORDER BY next`).toArray().map((r) => JSON.parse(r.body) as R);
  }

  put(w: R): void {
    this.init();
    this.sql.exec(`INSERT INTO ${this.table} (id, next, body) VALUES (?, ?, ?) ON CONFLICT (id) DO UPDATE SET next = excluded.next, body = excluded.body`, w.id, w.next, JSON.stringify(w));
  }

  remove(id: string): boolean {
    this.init();
    return this.sql.exec(`DELETE FROM ${this.table} WHERE id = ?`, id).rowsWritten > 0;
  }

  purge(): number {
    this.init();
    return this.sql.exec(`DELETE FROM ${this.table}`).rowsWritten;
  }

  nextAt(): number | undefined {
    this.init();
    return this.sql.exec<{ n: number | null }>(`SELECT MIN(next) AS n FROM ${this.table}`).one().n ?? undefined;
  }
}

export const publicWatch = ({ errors: _e, tries: _t, ...w }: Row): CloudAgentWatch => w;
/** 第 tries 次之后隔多久再查 (退避, 封顶在最后一档)。 */
export const stepOf = (tries: number, steps: readonly number[] = CLOUD_AGENT_WATCH_STEPS_S) => steps[Math.min(tries, steps.length - 1)]! * SEC;

/** 闹钟设在表里最早到期的一行, 没有就清掉。 */
export async function rearm(store: WatchStore<{ id: string; next: number }>, ctx: PluginContext, timer = TIMER_WATCH): Promise<void> {
  const next = store.nextAt();
  if (next === undefined) await ctx.timers.clear(timer);
  else await ctx.timers.set(timer, next);
}

/** 发送成功且拿到 messageId 时登记; 超过上限就不盯 (调用方自己轮询)。返回登记的 id。 */
export async function watch(store: WatchStore, ctx: PluginContext, w: Omit<CloudAgentWatch, "id" | "at" | "next">, now = Date.now()): Promise<string | null> {
  if (store.list().length >= CLOUD_AGENT_MAX_WATCHES) return null;
  const row: Row = { ...w, text: w.text.slice(0, PREVIEW), id: randomId("w_"), at: now, next: now + stepOf(0), tries: 0, errors: 0 };
  store.put(row);
  await rearm(store, ctx);
  return row.id;
}

const who = (w: CloudAgentWatch) => `「${w.agentName || w.agentId}」`;
const linkOf = (w: CloudAgentWatch) => ({ gateway: w.gateway, accountId: w.accountId, projectId: w.projectId });

/** 闹钟到点: 逐条查到期的; 回完了提醒并结束, 还在生成就退避, 超时或连续出错就提醒后放弃。 */
export async function fire(svc: CloudAgentService, store: WatchStore, ctx: PluginContext, now = Date.now()): Promise<void> {
  const core = ctx.core();
  for (const w of store.list().filter((x) => x.next <= now)) {
    try {
      const r = await svc.reply(w.gateway, w.agentId, w.messageId, w.accountId && w.projectId ? { accountId: w.accountId, projectId: w.projectId } : {});
      if (!r.pending) {
        store.remove(w.id);
        await notifyPluginGroup(core, svc.uid, `云 Agent ${who(w)} 回复了 "${w.text}":\n${(r.reply?.text ?? "").slice(0, REPLY_PREVIEW)}`, CLOUD_AGENT_ROUTE, linkOf(w));
        continue;
      }
      if (now - w.at >= CLOUD_AGENT_WATCH_MAX_MS) {
        store.remove(w.id);
        await notifyPluginGroup(core, svc.uid, `云 Agent ${who(w)} 超过 30 分钟还没回完 "${w.text}", 不再盯了`, CLOUD_AGENT_QUIET_ROUTE, linkOf(w));
        continue;
      }
      store.put({ ...w, tries: w.tries + 1, next: now + stepOf(w.tries + 1), errors: 0 });
    } catch (e) {
      const errors = w.errors + 1;
      if (errors >= MAX_ERRORS) {
        store.remove(w.id);
        await notifyPluginGroup(core, svc.uid, `云 Agent ${who(w)} 连续 ${MAX_ERRORS} 次取不到回复 (${e instanceof Error ? e.message : String(e)}), 不再盯了`, CLOUD_AGENT_QUIET_ROUTE, linkOf(w));
      } else store.put({ ...w, errors, tries: w.tries + 1, next: now + stepOf(w.tries + 1) });
    }
  }
  await rearm(store, ctx);
}
