import type { PDataItem, PDataList } from "@hx-aioa/protocol";

export type Row = { id: string; ver: number; rev: number; updated: number; deleted: number; body: string | null };
export type PutResult = { ok: PDataItem } | { conflict: PDataItem | null } | { error: string };
/** 插件给自己集合的行算的到点时刻 (没有返回 null), 内核记进 pdata_at, 按时刻取下一条不扫整表; of 的规则改了就加 v, 下次唤醒重算。 */
export type PDataAt = { v: number; of: (coll: string, item: PDataItem) => number | null };
export type PDataDue = { acct: string; id: string; at: number };

export const toItem = (r: Row): PDataItem => ({
  id: r.id,
  ver: r.ver,
  rev: r.rev,
  updated: r.updated,
  ...(r.deleted ? { deleted: true as const } : { body: JSON.parse(r.body ?? "null") }),
});

/** 写入后同步到点时刻用: 删了的或规则给不出有限时刻的都是 null。 */
export function atOf(spec: PDataAt, coll: string, item: PDataItem): number | null {
  const v = item.deleted ? null : spec.of(coll, item);
  return v !== null && Number.isFinite(v) ? v : null;
}

/** 一个存储引擎 (Hub SQLite 或 D1 的内存热副本) 对外的读写, 语义逐条一致 (#1438)。 */
export interface PDataEngine {
  rev(acct: string, plugin: string): number;
  list(acct: string, plugin: string, coll: string, since?: number, limit?: number): PDataList;
  get(acct: string, plugin: string, coll: string, id: string): PDataItem | null;
  put(acct: string, plugin: string, coll: string, id: string, ver: number, body: unknown, now?: number): PutResult;
  remove(acct: string, plugin: string, coll: string, id: string, ver: number, now?: number): PutResult;
  withPrefix(acct: string, plugin: string, coll: string, prefix: string): PDataItem[];
  due(plugin: string, coll: string, after: number, until: number, limit: number, offset?: number): PDataDue[];
  allWith(plugin: string, coll: string, fields: string[]): { acct: string; item: PDataItem }[];
  importRow(acct: string, plugin: string, coll: string, id: string, body: unknown, updated: number): boolean;
  purge(acct: string, plugin: string): number;
  dropAccount(acct: string): number;
}
