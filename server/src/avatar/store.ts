import { USER_PACK_PREFIX, parseRef, type AvatarPack, type AvatarPackFor, type AvatarRef } from "@hx-aioa/protocol";

// 头像统一 (#2123): 谁的头像指向哪里只存 avatar_ref 一张表 (holder 主键, WITHOUT ROWID 省主键自动索引那一行); 用户包存 avatar_pack, 内置包在协议, 插件包在清单
export function avatarSchema(sql: SqlStorage): void {
  sql.exec("CREATE TABLE IF NOT EXISTS avatar_ref (holder TEXT PRIMARY KEY, ref TEXT NOT NULL, by TEXT NOT NULL, at INTEGER NOT NULL) WITHOUT ROWID");
  sql.exec("CREATE TABLE IF NOT EXISTS avatar_pack (id TEXT PRIMARY KEY, body TEXT NOT NULL)");
}

export type RefRow = { ref: AvatarRef; by: string; at: number };
type PackBody = Omit<AvatarPack, "source" | "id">;

/** 整张表很小 (每个设过头像的对象一行), 每次唤醒第一次用时读一遍进内存, 之后读不进库; 写同时改内存。 */
export class AvatarStore {
  private refs: Map<string, RefRow> | null = null;
  private packs: AvatarPack[] | null = null;

  constructor(private readonly sql: SqlStorage) {}

  private load(): Map<string, RefRow> {
    if (this.refs) return this.refs;
    const m = new Map<string, RefRow>();
    for (const r of this.sql.exec<{ holder: string; ref: string; by: string; at: number }>("SELECT holder, ref, by, at FROM avatar_ref").toArray()) {
      const ref = parseRef(safeJson(r.ref));
      if (ref) m.set(r.holder, { ref, by: r.by, at: r.at });
    }
    this.refs = m;
    return m;
  }

  get(holder: string): AvatarRef | null {
    return this.load().get(holder)?.ref ?? null;
  }

  row(holder: string): RefRow | null {
    return this.load().get(holder) ?? null;
  }

  all(): ReadonlyMap<string, RefRow> {
    return this.load();
  }

  /** 写一行; 同值不重写 (每写一次计 1 行)。 */
  put(holder: string, ref: AvatarRef, by: string, at = Date.now()): boolean {
    const cur = this.load().get(holder);
    if (cur && JSON.stringify(cur.ref) === JSON.stringify(ref)) return false;
    this.sql.exec("INSERT INTO avatar_ref (holder, ref, by, at) VALUES (?, ?, ?, ?) ON CONFLICT(holder) DO UPDATE SET ref = excluded.ref, by = excluded.by, at = excluded.at", holder, JSON.stringify(ref), by, at);
    this.load().set(holder, { ref, by, at });
    return true;
  }

  del(holder: string): boolean {
    if (!this.load().has(holder)) return false;
    this.sql.exec("DELETE FROM avatar_ref WHERE holder = ?", holder);
    this.load().delete(holder);
    return true;
  }

  /** 迁移结果整份落库: 多的写, 少的删, 一样的不动。 */
  replaceAll(rows: Record<string, AvatarRef>, by: string, at = Date.now()): number {
    let n = 0;
    for (const h of [...this.load().keys()]) if (!(h in rows) && this.del(h)) n++;
    for (const [h, r] of Object.entries(rows)) if (this.put(h, r, by, at)) n++;
    return n;
  }

  userPacks(): AvatarPack[] {
    this.packs ??= this.sql
      .exec<{ id: string; body: string }>("SELECT id, body FROM avatar_pack")
      .toArray()
      .flatMap((r) => {
        const b = safeJson(r.body) as PackBody | null;
        return b && typeof b.name === "string" && Array.isArray(b.items) ? [{ ...b, id: r.id, source: "user" as const }] : [];
      })
      .sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
    return this.packs;
  }

  savePack(id: string, p: { name: string; for: AvatarPackFor; items: string[]; at: number }): AvatarPack {
    const body: PackBody = { name: p.name, for: p.for, items: p.items, at: p.at };
    this.sql.exec("INSERT INTO avatar_pack (id, body) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET body = excluded.body", id, JSON.stringify(body));
    this.packs = null;
    return { ...body, id, source: "user" };
  }

  dropPack(id: string): boolean {
    const n = this.sql.exec("DELETE FROM avatar_pack WHERE id = ?", id).rowsWritten;
    this.packs = null;
    return n > 0;
  }
}

export const newPackId = (): string => `${USER_PACK_PREFIX}${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}
