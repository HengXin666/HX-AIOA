import type { ChatMeta, FeedTag } from "@hx-aioa/protocol";
import { aop } from "./aop/run";
import type { Core } from "./core";
import { ApiFail } from "./http";
import { markDone } from "./migrations";
import { hasTable } from "./schema";
import { stable } from "./schema-ver";

// 插件数据交主人 VPS 存 (#1441, 切点 store.vps.call): 信息流已读信号与标签不再写 Hub 库, Hub 只留内存缓存
export type VpsStoreRow = { key: string; value: unknown; rev: number };
export type VpsStoreReq =
  | { op: "get"; keys: string[] }
  | { op: "put"; records: { key: string; value: unknown; rev?: number }[] }
  | { op: "list"; seg: string; since: number; limit: number }
  | { op: "delete"; seg: string };
export type VpsStoreRes = { records?: VpsStoreRow[]; revs?: number[]; more?: boolean; n?: number };
// 切点 store.vps.reach (#23241, 交接包 Worker 直连): core 回空, hxoa 插件给存插件数据那台的地址与加密过的管理令牌
export type VpsReachPoints = {
  "store.vps.reach": { in: { uid: string }; out: { base?: string; token?: string } };
};

// 键按 ␟ 分段 (hxoad pstore 的 seg 按段比, 空段通配)
export const SEP = "\u001f";
export const NS_SIGNAL = "aioa.feed_signal";
export const NS_TAGS = "aioa.feed_tags";
export const VPS_DOWN = "没有可用的 VPS 存储";
const MOVED_KEY = "feed_vps_v1";
const PUT_BATCH = 500;
// 迁移失败后多久再试, 免得每个请求都去敲连不上的 VPS
const RETRY_MS = 60_000;
const STATUS_DOWN = 503;
const CODE_DOWN = "vps_store";

export const vpsDown = () => new ApiFail(STATUS_DOWN, CODE_DOWN, VPS_DOWN);

/** 切点 store.vps.call: core 没有可用的存储, 回 503; hxoa 插件一层转主人一台 hxoad。 */
export const vpsStore = (core: Core, ns: string, req: VpsStoreReq): Promise<VpsStoreRes> =>
  aop.run(core, "store.vps.call", { uid: core.users.ownerId(), ns, req }, async () => {
    throw vpsDown();
  });

type OldSignal = { grp: string; item: string; account: string; state: string | null; label: string | null; note: string | null; rel?: string | null; opened: number | null; at: number; rev: number };
type Tags = { tags?: FeedTag[]; rev: number };

/** 信号行的值: 只带有值的字段。 */
export function signalValue(r: { state?: string | null; label?: string | null; note?: string | null; rel?: string | null; opened?: number | null; at: number }): Record<string, unknown> {
  const v: Record<string, unknown> = {};
  for (const k of ["state", "label", "note", "rel", "opened"] as const) if (r[k]) v[k] = r[k];
  return { ...v, at: r.at };
}

/** 每个 Hub 一份: 存量迁移的状态与信息流标签的内存缓存。 */
export class FeedVps {
  private done: boolean | null = null;
  private moving: Promise<boolean> | null = null;
  private failedAt = Number.NEGATIVE_INFINITY;
  private loadFailedAt = Number.NEGATIVE_INFINITY;
  private readonly tags = new Map<string, Tags>();

  constructor(private readonly sql: SqlStorage) {}

  /** 存量搬完了没有 (完成标记本实例读一次)。 */
  moved(): boolean {
    this.done ??= hasTable(this.sql, "ev_meta") && stable(this.sql, "ev_meta", "SELECT 1 FROM ev_meta WHERE k = ?", MOVED_KEY).length > 0; // 记进 schema_ver, 每次唤醒 init 都问一次也不读库 (#1751)
    return this.done;
  }

  /** 第一次用到时把存量搬到 VPS (带原 rev); 全部成功才删 Hub 的表与群资料里的标签, VPS 连不上旧表留着, 下次整份重搬。 */
  ready(core: Core, now = Date.now()): Promise<boolean> {
    if (this.moved()) return Promise.resolve(true);
    if (now - this.failedAt < RETRY_MS) return Promise.resolve(false);
    this.moving ??= this.move(core, now).finally(() => (this.moving = null));
    return this.moving;
  }

  private async move(core: Core, now: number): Promise<boolean> {
    const rows = hasTable(this.sql, "feed_signal") ? this.sql.exec<OldSignal>("SELECT * FROM feed_signal").toArray() : [];
    const metas = core.chats.chats().filter((m) => m.feedTags !== undefined || m.feedRev !== undefined);
    try {
      for (let i = 0; i < rows.length; i += PUT_BATCH) {
        const records = rows.slice(i, i + PUT_BATCH).map((r) => ({ key: [r.grp, r.account, r.item].join(SEP), value: signalValue(r), rev: r.rev }));
        await vpsStore(core, NS_SIGNAL, { op: "put", records });
      }
      if (metas.length) await vpsStore(core, NS_TAGS, { op: "put", records: metas.map((m) => ({ key: m.channel, value: { tags: m.feedTags ?? null, rev: m.feedRev ?? 0 } })) });
    } catch (e) {
      this.failedAt = now;
      console.warn("信息流数据搬到 VPS 失败, Hub 旧表留着:", e instanceof Error ? e.message : String(e));
      return false;
    }
    for (const m of metas) this.tags.set(m.channel, { ...(m.feedTags ? { tags: m.feedTags } : {}), rev: m.feedRev ?? 0 });
    this.sql.exec("DROP TABLE IF EXISTS feed_signal");
    this.done = true;
    for (const m of metas) core.chats.replaceChat(m);
    if (hasTable(this.sql, "ev_meta")) markDone(this.sql, MOVED_KEY, now);
    return true;
  }

  /** 信息流群的标签本实例取一次 (一次 get 取全部信息流群); 搬完之前标签还在群资料里, 不用取; VPS 连不上退回默认四类, 下次再取。 */
  async load(core: Core, now = Date.now()): Promise<void> {
    const want = () => core.chats.chats().filter((m) => m.view === "feed" && !this.tags.has(m.channel)).map((m) => m.channel);
    if (!want().length || now - this.loadFailedAt < RETRY_MS || !(await this.ready(core, now))) return;
    const keys = want();
    try {
      const got = keys.length ? await vpsStore(core, NS_TAGS, { op: "get", keys }) : {};
      const found = new Map((got.records ?? []).map((r) => [r.key, r.value as { tags: FeedTag[] | null; rev: number }]));
      for (const k of keys) if (!this.tags.has(k)) this.tags.set(k, tagsOf(found.get(k)));
    } catch (e) {
      this.loadFailedAt = now;
      console.warn("取信息流标签失败, 先按默认显示:", e instanceof Error ? e.message : String(e));
    }
  }

  /** 改一个群的标签表: 先写 VPS 再改缓存, Hub 库不写。 */
  async set(core: Core, channel: string, tags: FeedTag[] | undefined, rev: number): Promise<void> {
    if (!(await this.ready(core))) throw vpsDown();
    await vpsStore(core, NS_TAGS, { op: "put", records: [{ key: channel, value: { tags: tags ?? null, rev } }] });
    this.tags.set(channel, { ...(tags ? { tags } : {}), rev });
  }

  /** 搬完后这个信息流群的标签缓存里还没有 (同步给端之前要先取)。 */
  missing(meta: ChatMeta | null): boolean {
    return meta?.view === "feed" && !this.tags.has(meta.channel) && Date.now() - this.loadFailedAt >= RETRY_MS && this.moved();
  }

  /** 读群资料时叠上缓存的标签。 */
  overlay(meta: ChatMeta): ChatMeta {
    const t = this.tags.get(meta.channel);
    if (!t) return meta;
    const { feedTags: _t, feedRev: _r, ...rest } = meta;
    return { ...rest, ...(t.tags ? { feedTags: t.tags } : {}), ...(t.rev ? { feedRev: t.rev } : {}) } as ChatMeta;
  }

  /** 群资料落库: 搬完后去掉标签。 */
  strip(meta: ChatMeta): ChatMeta {
    if (!this.moved() || (meta.feedTags === undefined && meta.feedRev === undefined)) return meta;
    const { feedTags: _t, feedRev: _r, ...rest } = meta;
    return rest as ChatMeta;
  }

  /** 标签缓存的指纹 (GET /chats 的 ETag 带上, 标签改了不再回 304)。 */
  tag(): string {
    const text = JSON.stringify([...this.tags].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    let h = 0;
    for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  }
}

const tagsOf = (v: { tags: FeedTag[] | null; rev: number } | undefined): Tags => (v ? { ...(v.tags ? { tags: v.tags } : {}), rev: v.rev ?? 0 } : { rev: 0 });
