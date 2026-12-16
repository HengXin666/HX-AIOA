import { applyFeedSignal, FEED_READ_SCOPE, type FeedSignal, type FeedSignalFacts, type FeedSignalLabel, type FeedSignalPatch, type FeedSignalRel, type FeedSignalState } from "@hx-aioa/protocol";
import type { Core } from "./core";

type Row = { grp: string; item: string; account: string; state: string | null; label: string | null; note: string | null; rel: string | null; opened: number | null; at: number; rev: number };
const COLS = "grp, item, account, state, label, note, rel, opened, at, rev";
const READ_DONE_KEY = "feed_read_v1";

const signalOf = (r: Row): FeedSignal => ({
  group: r.grp,
  item: r.item,
  ...(r.state ? { state: r.state as FeedSignalState } : {}),
  ...(r.label ? { label: r.label as FeedSignalLabel } : {}),
  ...(r.note ? { note: r.note } : {}),
  ...(r.rel ? { rel: r.rel as FeedSignalRel } : {}),
  ...(r.opened ? { openedAt: r.opened } : {}),
  at: r.at,
  cursor: r.rev,
});

/**
 * 信息流反馈信号 (#678): 每个账号 × 每条条目一行, 只写真正变了的行 (状态表在协议 applyFeedSignal)。
 * 主键 (grp, item, account) 让按群读走主键前缀, 不另建索引: 每个索引都让每次写多算一行。
 * rev 是全表只增的游标, 取 max(现在, 上一个 + 1); 本次唤醒第一次写时读一次最大值。
 */
export class FeedSignals {
  private last = -1;

  constructor(private readonly sql: SqlStorage) {
    sql.exec("CREATE TABLE IF NOT EXISTS feed_signal (grp TEXT NOT NULL, item TEXT NOT NULL, account TEXT NOT NULL, state TEXT, label TEXT, note TEXT, rel TEXT, opened INTEGER, at INTEGER NOT NULL, rev INTEGER NOT NULL, PRIMARY KEY (grp, item, account)) WITHOUT ROWID");
    // 关联错了 (#732, feed.signal.rel): 老库补一列
    if (!sql.exec<{ name: string }>("SELECT name FROM pragma_table_info('feed_signal')").toArray().some((c) => c.name === "rel")) sql.exec("ALTER TABLE feed_signal ADD COLUMN rel TEXT");
  }

  private row(account: string, grp: string, item: string): Row | undefined {
    return this.sql.exec<Row>(`SELECT ${COLS} FROM feed_signal WHERE grp = ? AND item = ? AND account = ?`, grp, item, account).toArray()[0];
  }

  private nextRev(now: number): number {
    if (this.last < 0) this.last = this.sql.exec<{ m: number | null }>("SELECT MAX(rev) AS m FROM feed_signal").one().m ?? 0;
    this.last = Math.max(now, this.last + 1);
    return this.last;
  }

  /** 应用一次改动; 没变时不写, 返回当前行与是否写了。 */
  apply(account: string, p: FeedSignalPatch, now = Date.now()): { signal: FeedSignal | null; changed: boolean } {
    const cur = this.row(account, p.group, p.item);
    const facts: FeedSignalFacts | null = cur ? signalOf(cur) : null;
    const next = applyFeedSignal(facts, p, now);
    if (!next) return { signal: cur ? signalOf(cur) : null, changed: false };
    const r: Row = { grp: p.group, item: p.item, account, state: next.state ?? null, label: next.label ?? null, note: next.note ?? null, rel: next.rel ?? null, opened: next.openedAt ?? null, at: now, rev: this.nextRev(now) };
    this.sql.exec(
      `INSERT INTO feed_signal (${COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (grp, item, account) DO UPDATE SET state = excluded.state, label = excluded.label, note = excluded.note, rel = excluded.rel, opened = excluded.opened, at = excluded.at, rev = excluded.rev`,
      r.grp,
      r.item,
      r.account,
      r.state,
      r.label,
      r.note,
      r.rel,
      r.opened,
      r.at,
      r.rev,
    );
    return { signal: signalOf(r), changed: true };
  }

  /** 本人在这个群的全部信号 (客户端同步标记用)。 */
  mine(account: string, grp: string, since = 0): FeedSignal[] {
    return this.sql.exec<Row>(`SELECT ${COLS} FROM feed_signal WHERE grp = ? AND account = ? AND rev > ? ORDER BY rev`, grp, account, since).toArray().map(signalOf);
  }

  /** 群里游标之后的信号, 按游标先后, 最多 limit 条 (Agent 读增量); account 交给调用方换成名字。 */
  since(grp: string, cursor: number, limit: number): (FeedSignal & { account: string })[] {
    return this.sql.exec<Row>(`SELECT ${COLS} FROM feed_signal WHERE grp = ? AND rev > ? ORDER BY rev LIMIT ?`, grp, cursor, limit).toArray().map((r) => ({ ...signalOf(r), account: r.account }));
  }

  dropChannel(grp: string): void {
    this.sql.exec("DELETE FROM feed_signal WHERE grp = ?", grp);
  }

  forget(account: string): void {
    this.sql.exec("DELETE FROM feed_signal WHERE account = ?", account);
  }

  /** 一次性: 已经接入的群 Agent 的密钥补上读反馈的权限, 之后新接入的由 issueKey 带上。 */
  grantRead(core: Pick<Core, "chats" | "registry">, now = Date.now()): number {
    if (this.sql.exec("SELECT 1 FROM ev_meta WHERE k = ?", READ_DONE_KEY).toArray().length) return 0;
    let n = 0;
    for (const meta of core.chats.chats())
      for (const a of meta.agents ?? []) {
        const key = core.registry.key(a.keyId);
        if (!key || key.scopes.includes(FEED_READ_SCOPE)) continue;
        core.registry.saveKey({ ...key, scopes: [...key.scopes, FEED_READ_SCOPE] });
        n++;
      }
    this.sql.exec("INSERT INTO ev_meta (k, v) VALUES (?, ?) ON CONFLICT DO NOTHING", READ_DONE_KEY, now);
    return n;
  }
}
