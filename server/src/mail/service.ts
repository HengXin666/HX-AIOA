import { MAIL_CHANNEL, categoryOf, type Envelope, type MailInput, type MailVia, type RouteInfo } from "@hx-aioa/protocol";
import type { Timers } from "../timers";
import type { Core, Principal } from "../core";
import { bumpCard, cardNow, previewCard } from "./card";
import { MailD1, type MailQuery } from "./d1";
import { MailDocs, docIdOf, isDoc, type CardBatch } from "./docs";
import { draftMail, ensureMailChat, sameMail } from "./ingest";
import { migrateHubMail, type MigrateReport } from "./migrate";
import { mailScope, type MailScope } from "./scope";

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
// 每天增量对账的 seq 水位 (#1544), 存邮件设置表
const KEY_RECONCILE_SEQ = "reconcile_seq";
const KEY_RECONCILE_BOOT = "reconcile_boot"; // 自举整对翻到哪个索引 ev (#23111); null 是对完了或从没开过
/** 自举整对每天最多对几条索引 (Hub 里按 id 主键各读一行)。 */
export const BOOT_BATCH = 500;
const IN_CHUNK = 90; // DO 的 SQL 每句最多 100 个绑定参数
// 推送 "短时间同类合并" 要看近期同类: 信不在 ev 里, 本实例记最近几封 (#1594)
const RECENT_DOCS = 50;
// 卡的落库改动按窗口合并 (#1608): 距上次落库超过窗口的第一封立刻落库, 窗口内后来的到点一次落库; 要响铃的不排队
// 窗口 15 分钟 (主人定, 满载稳在约 300 行/天); 窗口内在线端照样立刻收到帧
export const CARD_BATCH_MS = 15 * 60_000;
export const CARD_TIMER = "mail-card";
type MailEv = Envelope & { kind: "event" };
const rings = (r: RouteInfo): boolean => r.action === "alert" || r.action === "push";

export type DocIn = { input: MailInput; via: MailVia; dedupe: string | null; who: Principal };
export type Peek = { id: string; prev: Envelope | null };
export type DocOut = { id: string; delivered: number; channel?: string; fresh: boolean; same?: boolean };

export class MailService {
  readonly d1: MailD1;
  readonly docs: MailDocs;
  private readonly recent: Envelope[] = [];
  // 窗口内攒着还没落到卡上的信 (旧到新) 与上次落库时间; 内存一份, VPS 一份 (实例回收后从 VPS 接上)
  private batch: { docs: MailEv[]; route: RouteInfo } | null = null;
  private wrote = 0;
  private restored = false;
  now = () => Date.now();
  private conf = new Map<string, unknown>();
  private ready: Promise<void> | null = null;
  migrated: MigrateReport | null = null;

  constructor(
    db: D1Database | null | undefined,
    private readonly sql: SqlStorage,
    private readonly core: () => Core,
    private readonly timers: Pick<Timers, "set" | "clear"> | null = null,
  ) {
    this.d1 = new MailD1(db ?? null);
    this.docs = new MailDocs(core);
  }

  /** 收信前要的旧信 (#1968): 切面拿它与转发记录 (D1) 一起等; 冷实例顺带取聚合卡窗口。VPS 不在时返回 null。 */
  async peek(dedupe: string | null): Promise<Peek | null> {
    const id = await docIdOf(dedupe);
    try {
      const pre = await this.peekScoped(dedupe, id);
      if (pre !== undefined) return { id, prev: pre };
      const r = await this.docs.peek(id, !this.restored);
      if (r.batch !== undefined) await this.restore(r.batch);
      return { id, prev: r.prev };
    } catch {
      return null;
    }
  }

  /** 一批收信里 (#2021): 第一封时整批的旧信一次取齐, 之后各封从这里拿; 不在批里或没取到给 undefined (照单封取)。 */
  private async peekScoped(dedupe: string | null, id: string): Promise<Envelope | null | undefined> {
    const s = this.scopeOf(dedupe);
    if (!s) return undefined;
    s.peek ??= (async () => {
      try {
        const ids = await Promise.all([...s.dedupes].map((d) => docIdOf(d)));
        const r = await this.docs.peekMany(ids, !this.restored);
        if (r.batch !== undefined) await this.restore(r.batch);
        return r.prev;
      } catch {
        return null;
      }
    })();
    const m = await s.peek;
    return m?.has(id) ? m.get(id)! : undefined;
  }

  // 这封的去重键在正在处理的一批里才用批里取齐的结果
  private scopeOf(dedupe: string | null): MailScope | undefined {
    if (!dedupe || typeof this.core !== "function") return undefined; // 单测里有不带 Core 的服务
    const s = mailScope(this.core());
    return s?.dedupes.has(dedupe) ? s : undefined;
  }

  /**
   * 收一封信存插件后端 (#1594): 解析同内核, 整封信存 VPS, 记索引, 群里聚合卡加一; ev 至多插 1 条 (新起一张卡时)。
   * VPS 不在时返回 null, 调用方退回内核照旧写 ev (降级写 CF, 读路径兜底 ev)。
   * 往返 (#1968): 旧信一次取 (peek), 整封信与卡窗口一次写, 索引与卡并行; 返回存好的信, 切面不再回 VPS 重读。
   */
  async ingest(core: Core, x: DocIn, got?: Peek | null): Promise<(DocOut & { doc?: MailEv }) | null> {
    const p = got === undefined ? await this.peek(x.dedupe) : got;
    if (!p) return null;
    const { id, prev } = p;
    const d = await draftMail(core, x.input, x.via, prev);
    if (sameMail(prev, d, x.input, x.who)) return { id, delivered: 1, channel: MAIL_CHANNEL, fresh: false, same: true };
    const doc = { id, seq: 0, ts: d.ts ?? Date.now(), kind: "event", source: d.source, priority: d.priority, channel: MAIL_CHANNEL, data: d.data } as MailEv;
    if (d.key) doc.dedupeKey = d.key;
    ensureMailChat(core);
    const route = await core.pipeline.routeOf(doc, null, this.recent);
    const plan = await this.plan(core, doc, route);
    try {
      await this.docs.putWith(doc, plan.record);
    } catch {
      plan.undo();
      return null;
    }
    await core.files.track(prev, doc);
    // 同一批里同一 Message-ID 再来一封要看到刚存的这封 (#2021)
    const s = this.scopeOf(x.dedupe);
    if (s?.peek) (await s.peek)?.set(id, doc);
    this.recent.push(doc);
    if (this.recent.length > RECENT_DOCS) this.recent.shift();
    await Promise.all([this.index(doc), plan.apply()]);
    return { id, delivered: route.action === "drop" ? 0 : 1, channel: MAIL_CHANNEL, fresh: !prev, doc };
  }

  /**
   * 一封信怎么落到卡上: 要响铃, 要新起一张, 或距上次落库已过窗口就连同攒着的立刻落库; 否则攒起来, 发一帧, 排窗口到点。
   * 内存里的窗口当场改 (同一实例并发的信不丢), 落库与帧等整封信写成后由 apply 做; 写失败 undo 退回。
   */
  private async plan(core: Core, doc: MailEv, route: RouteInfo): Promise<{ record: CardBatch; apply: () => Promise<void>; undo: () => void }> {
    await this.restore();
    const now = this.now();
    const { prev, fresh } = await cardNow(core);
    // 要新起一张时攒着的不再算: 它们已随帧上过旧卡, 主人读过那张
    const before = { batch: this.batch, wrote: this.wrote };
    const docs = fresh ? [doc] : [...(this.batch?.docs ?? []), doc];
    if (rings(route) || fresh || !prev || now - this.wrote >= CARD_BATCH_MS) {
      this.batch = null;
      this.wrote = now;
      const undo = () => {
        if (this.batch === null && this.wrote === now) Object.assign(this, before);
      };
      return { record: { ids: [], route, wrote: now }, undo, apply: async () => (await this.timers?.clear(CARD_TIMER), void (await bumpCard(core, docs, route))) };
    }
    const batch = { docs, route };
    this.batch = batch;
    const undo = () => {
      if (this.batch === batch) this.batch = before.batch;
    };
    return {
      record: { ids: docs.map((x) => x.id), route, wrote: this.wrote },
      undo,
      apply: async () => (previewCard(core, prev, docs), await this.timers?.set(CARD_TIMER, this.wrote + CARD_BATCH_MS, true)),
    };
  }

  private async write(core: Core, docs: MailEv[], route: RouteInfo, now: number): Promise<void> {
    this.batch = null;
    this.wrote = now;
    await this.timers?.clear(CARD_TIMER);
    await bumpCard(core, docs, route);
    await this.docs.saveBatch({ ids: [], route, wrote: now }).catch(() => undefined);
  }

  // 冷实例第一次: 从 VPS 接上次落库时间与攒着的信 (收信时 peek 已顺带取来就不再单取)
  private async restore(got?: CardBatch | null): Promise<void> {
    if (this.restored) return;
    this.restored = true;
    const b = got !== undefined ? got : await this.docs.batch().catch(() => null);
    if (!b) return;
    this.wrote = Math.max(this.wrote, b.wrote);
    if (this.batch || !b.ids.length) return;
    const fetched = await this.docs.get(b.ids).catch(() => new Map<string, Envelope>());
    const docs = b.ids.flatMap((id) => fetched.get(id) ?? []) as MailEv[];
    if (docs.length) this.batch = { docs, route: b.route as RouteInfo };
  }

  /** 窗口到点 (软定时, 回收后也会探一次): 攒着的信一次落到卡上; 没有就什么都不做。 */
  async flushCard(core: Core): Promise<void> {
    await this.restore();
    if (this.batch) await this.write(core, this.batch.docs, this.batch.route, this.now());
  }

  /** 列表与详情: 存在后端的信从 VPS 取, 改前进 ev 的旧信回 Hub 取; VPS 不在时新信当取不到。 */
  async envelopes(core: Core, ids: string[]): Promise<Envelope[]> {
    const got = await this.docs.get(ids).catch(() => new Map<string, Envelope>());
    return (await Promise.all(ids.map(async (id) => (isDoc(id) ? (got.get(id) ?? []) : ((await core.store.get(id)) ?? []))))).flat().filter((ev) => !ev.deleted);
  }

  /** 删一封存在后端的信: 正文引用减一, 去掉索引与 VPS 里的整封信。 */
  async drop(core: Core, doc: Envelope): Promise<void> {
    if (doc.kind === "event" && doc.data.file) {
      const { file: _f, ...data } = doc.data;
      await core.files.track(doc, { ...doc, data });
    }
    await this.unindex(doc.id);
    await this.docs.remove(doc.id);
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

  async delConf(k: string): Promise<void> {
    await this.init();
    await this.d1.delConf(k);
    this.conf.delete(k);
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
    await this.docs.wipe().catch((e: unknown) => console.warn("清 VPS 邮件失败:", String(e)));
  }

  async purge(): Promise<number> {
    await this.init();
    this.conf.clear();
    return this.d1.purge();
  }

  async forwarded(dedupe: string): Promise<boolean> {
    await this.init();
    // 一批收信 (#2021) 的转发记录第一封时一次查齐
    const s = this.scopeOf(dedupe);
    if (s) {
      s.fwd ??= this.d1.forwardedMany([...s.dedupes]).catch(() => null);
      const got = await s.fwd;
      if (got) return got.has(dedupe);
    }
    return this.d1.forwarded(dedupe);
  }

  async markForwarded(dedupe: string): Promise<void> {
    await this.init();
    await this.d1.markForwarded(dedupe);
    const s = this.scopeOf(dedupe);
    if (s?.fwd) (await s.fwd)?.add(dedupe);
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
    // 存在插件后端的信不在 ev 里, 不按 ev 判 (#1594)
    const alive = new Set(this.sql.exec<{ id: string }>("SELECT id FROM ev WHERE grp = ?1 AND topic IS NULL AND gone IS NULL UNION ALL SELECT id FROM ev WHERE grp = ?1 AND topic IS NOT NULL AND gone IS NULL", MAIL_CHANNEL).toArray().map((r) => r.id));
    return this.d1.reconcile(alive, now - FWD_KEEP_MS, isDoc);
  }

  /**
   * 每天的对账 (#1544): 撤回会以新 seq 重写这一行, 所以只读邮件群 seq 水位之后的行, 已撤回的删索引, 不再整读邮件群全部 id。
   * 水位存设置表 (每天 1 行 D1 写); 没有水位 (第一次) 整对一次。清空群仍走 reconcile 整对, 删群仍清空。
   */
  async reconcileDaily(now = Date.now()): Promise<number> {
    if (!this.d1.db) return 0;
    await this.init();
    const mark = this.getConf<number | null>(KEY_RECONCILE_SEQ, null);
    const head = this.sql.exec<{ m: number | null }>("SELECT MAX(seq) AS m FROM ev").one().m ?? 0;
    const gone = (q: string) => this.sql.exec<{ id: string }>(q, MAIL_CHANNEL, mark ?? 0).toArray().map((r) => r.id);
    // 没有水位 (第一次, 设置丢了) 不再整读邮件群全部 id (#23111): 水位定在此刻的头, 之前的按索引翻页, 每天对一页
    if (mark === null) await this.setConf(KEY_RECONCILE_BOOT, "");
    const n = mark === null ? 0 : await this.d1.dropGone([...gone("SELECT id FROM ev INDEXED BY ev_stream WHERE grp = ?1 AND topic IS NULL AND seq > ?2 AND gone IS NOT NULL"), ...gone("SELECT id FROM ev INDEXED BY ev_grp_topic WHERE grp = ?1 AND topic IS NOT NULL AND seq > ?2 AND gone IS NOT NULL")], now - FWD_KEEP_MS);
    if (head !== mark) await this.setConf(KEY_RECONCILE_SEQ, head);
    return n + (await this.reconcileBoot(now));
  }

  /** 自举整对的一页 (#23111): 索引里接着翻 BOOT_BATCH 条, 不在邮件群或已撤回的删掉 (同 reconcile 的判定, 存在插件后端的不判); 翻完记 null。 */
  private async reconcileBoot(now: number): Promise<number> {
    const after = this.getConf<string | null>(KEY_RECONCILE_BOOT, null);
    if (after === null) return 0;
    const ids = await this.d1.page(after, BOOT_BATCH);
    const check = ids.filter((id) => !isDoc(id));
    const alive = new Set<string>();
    for (let i = 0; i < check.length; i += IN_CHUNK) {
      const part = check.slice(i, i + IN_CHUNK);
      for (const r of this.sql.exec<{ id: string }>(`SELECT id FROM ev WHERE id IN (${part.map(() => "?").join(", ")}) AND grp = ? AND gone IS NULL`, ...part, MAIL_CHANNEL).toArray()) alive.add(r.id);
    }
    const n = await this.d1.dropGone(check.filter((id) => !alive.has(id)), now - FWD_KEEP_MS);
    await this.setConf(KEY_RECONCILE_BOOT, ids.length < BOOT_BATCH ? null : ids[ids.length - 1]);
    return n;
  }
}
