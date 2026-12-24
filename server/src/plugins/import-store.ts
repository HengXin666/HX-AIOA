import type { ImportedPlugin } from "@hx-aioa/protocol";

// manifest 存原文 (JSON), 放行与详情照市场源一样从这里读 plugin.json, 提示词与介绍
export type ImportRow = ImportedPlugin & { manifest: string; prompt: string; readme: string };

/** 管理员导入的单个插件 (#118): 每个 id 只留当前版本, 更新要升版本重新导入。 */
export class ImportStore {
  constructor(private readonly sql: SqlStorage) {
    sql.exec("CREATE TABLE IF NOT EXISTS plugin_import (id TEXT PRIMARY KEY, body TEXT NOT NULL)");
  }

  list(): ImportRow[] {
    return this.sql.exec<{ body: string }>("SELECT body FROM plugin_import").toArray().map((r) => JSON.parse(r.body) as ImportRow).sort((a, b) => a.at - b.at);
  }

  get(id: string): ImportRow | null {
    const r = this.sql.exec<{ body: string }>("SELECT body FROM plugin_import WHERE id = ?", id).toArray()[0];
    return r ? (JSON.parse(r.body) as ImportRow) : null;
  }

  put(row: ImportRow): void {
    this.sql.exec("INSERT INTO plugin_import (id, body) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET body = excluded.body", row.id, JSON.stringify(row));
  }

  drop(id: string): boolean {
    return this.sql.exec("DELETE FROM plugin_import WHERE id = ?", id).rowsWritten > 0;
  }
}

/** 列表上给的: 不带清单与正文。 */
export const importMeta = ({ id, name, version, at, by, link }: ImportRow): ImportedPlugin => ({ id, name, version, at, by, ...(link ? { link } : {}) });
