import type { Envelope } from "@hx-aioa/protocol";
import { randomId } from "../auth";
import type { Core } from "../core";
import { vpsStore } from "../feed-store";

// 邮件插件后端 (#1594): 整封信 (信封形状, 同列表接口返回的) 存主人 hxoad 的 pstore 永久命名空间, Hub 的 ev 不写
export const NS_MAIL = "aioa.mail";
// 存在后端的信的 id 前缀; 改前进 ev 的旧信是 e_ / m_, 读路径据此决定回不回 ev
export const DOC_PREFIX = "ml_";
const HASH_CHARS = 24;
// pstore 一次 get 的键数上限与 put 同为 500, 列表一页最多 200, 一次取完
const GET_BATCH = 500;

// 聚合卡窗口里攒着的信与上次落库时间 (#1608), 存同一命名空间, 实例回收后窗口到点照样落库
const BATCH_KEY = "card_batch";
export type CardBatch = { ids: string[]; route: unknown; wrote: number };

export const isDoc = (id: string) => id.startsWith(DOC_PREFIX);

/** 有 Message-ID 的信 id 由去重键算出 (重投落到同一条), 没有的随机。 */
export async function docIdOf(dedupe: string | null): Promise<string> {
  if (!dedupe) return randomId(DOC_PREFIX);
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(dedupe)));
  return DOC_PREFIX + [...h].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, HASH_CHARS);
}

/** 读写都经切点 store.vps.call; VPS 不在时抛错, 由调用方决定退回内核 (写) 或当没有 (读)。 */
export class MailDocs {
  constructor(private readonly core: () => Core) {}

  async put(doc: Envelope): Promise<void> {
    await vpsStore(this.core(), NS_MAIL, { op: "put", records: [{ key: doc.id, value: doc }] });
  }

  async get(ids: string[]): Promise<Map<string, Envelope>> {
    const out = new Map<string, Envelope>();
    const want = ids.filter(isDoc);
    for (let i = 0; i < want.length; i += GET_BATCH) {
      const r = await vpsStore(this.core(), NS_MAIL, { op: "get", keys: want.slice(i, i + GET_BATCH) });
      for (const x of r.records ?? []) out.set(x.key, x.value as Envelope);
    }
    return out;
  }

  async one(id: string): Promise<Envelope | null> {
    return isDoc(id) ? ((await this.get([id])).get(id) ?? null) : null;
  }

  /** 收信前一次取齐 (#1968): 同 id 的旧信, 冷实例顺带取聚合卡窗口, 一次往返。 */
  async peek(id: string, withBatch: boolean): Promise<{ prev: Envelope | null; batch?: CardBatch | null }> {
    const r = await this.peekMany([id], withBatch);
    return { prev: r.prev.get(id) ?? null, ...(r.batch !== undefined ? { batch: r.batch } : {}) };
  }

  /** 一批收信 (#2021) 的旧信一次取齐: 每个 id 都有一项 (没有的是 null), 冷实例顺带取聚合卡窗口。 */
  async peekMany(ids: string[], withBatch: boolean): Promise<{ prev: Map<string, Envelope | null>; batch?: CardBatch | null }> {
    const want = [...new Set(ids.filter(isDoc))].slice(0, GET_BATCH - 1);
    const keys = [...want, ...(withBatch ? [BATCH_KEY] : [])];
    const r = keys.length ? await vpsStore(this.core(), NS_MAIL, { op: "get", keys }) : { records: [] };
    const of = (k: string) => r.records?.find((x) => x.key === k)?.value;
    const prev = new Map(want.map((id) => [id, (of(id) as Envelope | undefined) ?? null]));
    return { prev, ...(withBatch ? { batch: (of(BATCH_KEY) as CardBatch | undefined) ?? null } : {}) };
  }

  /** 整封信与聚合卡窗口一次写 (#1968), 不再分两次往返。 */
  async putWith(doc: Envelope, b: CardBatch): Promise<void> {
    await vpsStore(this.core(), NS_MAIL, { op: "put", records: [{ key: doc.id, value: doc }, { key: BATCH_KEY, value: b }] });
  }

  async remove(id: string): Promise<void> {
    await vpsStore(this.core(), NS_MAIL, { op: "delete", seg: id });
  }

  async batch(): Promise<CardBatch | null> {
    const r = await vpsStore(this.core(), NS_MAIL, { op: "get", keys: [BATCH_KEY] });
    return (r.records?.[0]?.value as CardBatch | undefined) ?? null;
  }

  async saveBatch(b: CardBatch): Promise<void> {
    await vpsStore(this.core(), NS_MAIL, { op: "put", records: [{ key: BATCH_KEY, value: b }] });
  }

  async wipe(): Promise<void> {
    await vpsStore(this.core(), NS_MAIL, { op: "delete", seg: "" });
  }
}
