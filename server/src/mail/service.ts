import { MAIL_CHANNEL, categoryOf, type Envelope } from "@hx-aioa/protocol";
import { MailD1, type MailQuery } from "./d1";
import { migrateHubMail, type MigrateReport } from "./migrate";

// 规则转发过的信 (按去重键) 保留 30 天: 重投时不再转, 转完删掉的也不会复活
const FWD_KEEP_MS = 30 * 86_400_000;

/** 一条邮件群消息的索引行; 不是邮件或消息已删返回 null。 */
export function rowOf(ev: Envelope) {
  if (ev.kind !== "event" || ev.deleted || ev.channel !== MAIL_CHANNEL || !ev.data.mail) return null;
  const m = ev.data.mail;
  return { ev: ev.id, ts: ev.ts, account: m.to ?? "", vendor: m.vendor, frm: m.from, subj: ev.data.title, cat: m.category ?? categoryOf(m.from) };
}

/**
 * 邮件插件的服务: 索引, 计数, 设置, 转发记录都在 D1 (MailD1); 第一次用到时建表, 搬一次 Hub 里的旧表, 读一次设置。
 * 没绑 D1 时索引与计数为空, 设置只在内存 (重启丢), 收信与验证码照常。
 */
export class MailService {
  readonly d1: MailD1;
  private conf = new Map<string, unknown>();
  private ready: Promise<void> | null = null;
  migrated: MigrateReport | null = null;

  constructor(
    db: D1Database | null | undefined,
    private readonly sql: SqlStorage,
  ) {
    this.d1 = new MailD1(db ?? null);
  }

  /** 每个实例一次: 建表, 迁移旧数据, 读设置; 失败下次再试。 */
  init(): Promise<void> {
    this.ready ??= (async () => {
      if (!this.d1.db) return;
      await this.d1.ensure();
      // 迁移失败不拦收信, 去重, 验证码与转发 (旧表留着, 隔 6 小时再搬)
      this.migrated = await migrateHubMail(this.sql, this.d1).catch((e: unknown) => (console.error("邮件索引迁移失败:", e), null));
      for (const r of await this.d1.confAll()) this.conf.set(r.k, JSON.parse(r.v));
    })().catch((e: unknown) => {
      this.ready = null;
      throw e;
    });
    return this.ready;
  }

  /** 读设置 (先 init), 没有时给默认值。 */
  getConf<T>(k: string, fallback: T): T {
    return (this.conf.has(k) ? this.conf.get(k) : fallback) as T;
  }

  async setConf(k: string, v: unknown): Promise<void> {
    await this.init();
    await this.d1.setConf(k, JSON.stringify(v));
    this.conf.set(k, v);
  }

  async index(ev: Envelope): Promise<void> {
    const r = rowOf(ev);
    if (!r) return;
    await this.init();
    await this.d1.add(r);
  }

  async unindex(id: string): Promise<void> {
    await this.init();
    await this.d1.remove(id);
  }

  async wipe(): Promise<void> {
    await this.init();
    await this.d1.wipe();
  }

  async purge(): Promise<number> {
    await this.init();
    this.conf.clear();
    return this.d1.purge();
  }

  async forwarded(dedupe: string): Promise<boolean> {
    await this.init();
    return this.d1.forwarded(dedupe);
  }

  async markForwarded(dedupe: string): Promise<void> {
    await this.init();
    await this.d1.markForwarded(dedupe);
  }

  async list(q: MailQuery): Promise<string[]> {
    await this.init();
    return this.d1.list(q);
  }

  async facets() {
    await this.init();
    return this.d1.facets();
  }

  /** 对账: Hub 里邮件群还在的消息 id (ev_stream 与 ev_grp_topic 两路, 只取 id, #1462) 之外的索引行删掉, 顺带删过期转发记录。 */
  async reconcile(now = Date.now()): Promise<number> {
    if (!this.d1.db) return 0;
    await this.init();
    const alive = new Set(this.sql.exec<{ id: string }>("SELECT id FROM ev WHERE grp = ?1 AND topic IS NULL AND gone IS NULL UNION ALL SELECT id FROM ev WHERE grp = ?1 AND topic IS NOT NULL AND gone IS NULL", MAIL_CHANNEL).toArray().map((r) => r.id));
    return this.d1.reconcile(alive, now - FWD_KEEP_MS);
  }
}
