import { applyFeedSignal, FEED_READ_SCOPE, type FeedSignal, type FeedSignalLabel, type FeedSignalPatch, type FeedSignalRel, type FeedSignalState } from "@hx-aioa/protocol";
import type { Core } from "./core";
import { NS_SIGNAL, SEP, signalValue, vpsDown, vpsStore, type VpsStoreRow } from "./feed-store";
import { markDone } from "./migrations";

export const READ_DONE_KEY = "feed_read_v1";
// 本人信号一次读回的页大小 (hxoad 一页最多 1000)
const MINE_PAGE = 1000;

type Value = { state?: string; label?: string; note?: string; rel?: string; opened?: number; at: number };
type Row = VpsStoreRow & { value: Value };

const keyOf = (grp: string, account: string, item: string) => [grp, account, item].join(SEP);
const partsOf = (key: string) => {
  const [grp = "", account = "", ...item] = key.split(SEP);
  return { grp, account, item: item.join(SEP) };
};

const signalOf = (r: Row): FeedSignal => {
  const { grp, item } = partsOf(r.key);
  const v = r.value;
  return {
    group: grp,
    item,
    ...(v.state ? { state: v.state as FeedSignalState } : {}),
    ...(v.label ? { label: v.label as FeedSignalLabel } : {}),
    ...(v.note ? { note: v.note } : {}),
    ...(v.rel ? { rel: v.rel as FeedSignalRel } : {}),
    ...(v.opened ? { openedAt: v.opened } : {}),
    at: v.at,
    cursor: r.rev,
  };
};

/**
 * 信息流反馈信号 (#678): 每个账号 × 每条条目一行, 只写真正变了的行 (状态表在协议 applyFeedSignal)。
 * #1441 起存主人 VPS 的 hxoad (命名空间 aioa.feed_signal, 键 群␟账号␟条目), Hub 库不写; rev 由 hxoad 发, 全表只增, 取 max(现在, 上一个 + 1)。
 */
export class FeedSignals {
  constructor(private readonly sql: SqlStorage) {}

  private async vps(core: Core) {
    if (!(await core.chats.feed.ready(core))) throw vpsDown();
  }

  /** 应用一批改动: 1 次 get + 至多 1 次 put; 返回每条有值的当前行与写了几条。 */
  async apply(core: Core, account: string, patches: FeedSignalPatch[], now = Date.now()): Promise<{ signals: FeedSignal[]; changed: number }> {
    await this.vps(core);
    const keys = [...new Set(patches.map((p) => keyOf(p.group, account, p.item)))];
    const got = await vpsStore(core, NS_SIGNAL, { op: "get", keys });
    const cur = new Map((got.records ?? []).map((r) => [r.key, r as Row]));
    const writes: Row[] = [];
    const out: (Row | undefined)[] = [];
    for (const p of patches) {
      const key = keyOf(p.group, account, p.item);
      const c = cur.get(key);
      const next = applyFeedSignal(c ? signalOf(c) : null, p, now);
      if (!next) {
        out.push(c);
        continue;
      }
      const row: Row = { key, value: signalValue({ ...next, opened: next.openedAt ?? null, at: now }) as Value, rev: 0 };
      cur.set(key, row);
      writes.push(row);
      out.push(row);
    }
    if (writes.length) {
      const res = await vpsStore(core, NS_SIGNAL, { op: "put", records: writes.map(({ key, value }) => ({ key, value })) });
      writes.forEach((w, i) => (w.rev = res.revs?.[i] ?? 0));
    }
    return { signals: out.filter((r): r is Row => !!r).map(signalOf), changed: writes.length };
  }

  /** 本人在这个群的全部信号 (客户端同步标记用), 按游标先后。 */
  async mine(core: Core, account: string, grp: string, since = 0): Promise<FeedSignal[]> {
    await this.vps(core);
    const out: FeedSignal[] = [];
    for (let at = since; ; ) {
      const page = await vpsStore(core, NS_SIGNAL, { op: "list", seg: [grp, account, ""].join(SEP), since: at, limit: MINE_PAGE });
      const rows = (page.records ?? []) as Row[];
      out.push(...rows.map(signalOf));
      if (!page.more || !rows.length) return out;
      at = rows.at(-1)!.rev;
    }
  }

  /** 群里游标之后的信号, 按游标先后, 最多 limit 条 (Agent 读增量); account 交给调用方换成名字。 */
  async since(core: Core, grp: string, cursor: number, limit: number): Promise<(FeedSignal & { account: string })[]> {
    await this.vps(core);
    const page = await vpsStore(core, NS_SIGNAL, { op: "list", seg: grp + SEP, since: cursor, limit });
    return ((page.records ?? []) as Row[]).map((r) => ({ ...signalOf(r), account: partsOf(r.key).account }));
  }

  async dropChannel(core: Core, grp: string): Promise<void> {
    await this.vps(core);
    await vpsStore(core, NS_SIGNAL, { op: "delete", seg: grp + SEP });
  }

  async forget(core: Core, account: string): Promise<void> {
    await this.vps(core);
    await vpsStore(core, NS_SIGNAL, { op: "delete", seg: SEP + account + SEP });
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
    markDone(this.sql, READ_DONE_KEY, now);
    return n;
  }
}
