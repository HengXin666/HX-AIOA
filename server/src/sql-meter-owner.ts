import { pluginTablePrefix } from "./plugins/sdk/table";

// 语句里的表: FROM / INTO / UPDATE / JOIN / 建表 / 建索引 ON 后面的名字
const TABLE_AT = /\b(?:FROM|INTO|UPDATE|JOIN|TABLE(?: IF NOT EXISTS)?|ON)\s+(p_[a-z0-9_]+)/gi;
const MEMO_MAX = 2000;

/** 语句碰到的插件表归哪个插件: prefixes 是 [前缀, 插件 id], 取最长的前缀; 碰到多个插件只认第一张表。 */
export function pluginOfStmt(stmt: string, prefixes: [string, string][]): string | null {
  for (const m of stmt.matchAll(TABLE_AT)) {
    const t = m[1]!.toLowerCase();
    let best: [string, string] | null = null;
    for (const p of prefixes) if (t.startsWith(p[0]) && (!best || p[0].length > best[0].length)) best = p;
    if (best) return best[1];
  }
  return null;
}

/**
 * 按表归插件 (#1442): 表名带 `p_<插件>_` 前缀的语句, 不管从哪条路径跑 (插件 ctx.sql, 内核切面直接调插件的存储), 都记在表的主人名下,
 * 读写口径与入口标记 (#1191) 相同, 只是归属先看表。插件宿主启用时登记有哪些插件。
 */
export class TableOwners {
  private prefixes: [string, string][] = [];
  private readonly memo = new Map<string, string>();

  set(ids: string[]): void {
    this.prefixes = ids.map((id): [string, string] => [pluginTablePrefix(id), id]);
    this.memo.clear();
  }

  of(stmt: string): string {
    if (!this.prefixes.length) return "";
    let v = this.memo.get(stmt);
    if (v === undefined) {
      v = pluginOfStmt(stmt, this.prefixes) ?? "";
      if (this.memo.size < MEMO_MAX) this.memo.set(stmt, v);
    }
    return v;
  }
}
