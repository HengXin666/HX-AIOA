import type { GrantAdvices } from "../ctx/grant-points";
import { ApiFail } from "../http";
import { KEEP_MS, runRowOf, type RunRow } from "../cloud-agent/run-hub";
import type { HxoaHub } from "./plugin";
import { onlineConns } from "./push";

// hxoad 上回合派生态的命名空间 (#1439, 契约见 HengXin666/hxoa pstore); 过期与 Hub 表的清理同为一周
const NS = "cloud-agent.runs";
const TTL_S = KEEP_MS / 1000;
const NOT_FOUND = 404;
const keyOf = (uid: string, gateway: string, mid: string) => `${uid}/${gateway}/${mid}`;
const q = (p: Record<string, string | number>) => `?${new URLSearchParams(Object.entries(p).map(([k, v]): [string, string] => [k, String(v)]))}`;
const rowsOf = (v: unknown): RunRow[] => (Array.isArray(v) ? v.flatMap((x) => (typeof x === "object" && x !== null ? [runRowOf((x as { value?: unknown }).value)] : [])).filter((r): r is RunRow => !!r) : []);
const warn = (what: string, e: unknown) => console.warn(`hxoad ${what}回合派生态失败:`, e instanceof Error ? e.message : String(e));

/**
 * 切点 cloud-agent.runs.store 上 hxoa 插件的一层 (#1439): 交给这个账号推送开着且此刻在线的 hxoad 存 (同 cloud-agent.bridge.watch 的挑法);
 * get 没有交给下一层, list 与下一层 (Hub 表的存量) 合并, drop 两边都删; 连不上或老版本 (404) 换下一台, 都不行交给下一层。
 */
export const RUNS_ASPECTS: GrantAdvices<HxoaHub> = {
  "cloud-agent.runs.store": async (hub, jp, next) => {
    const x = jp.input;
    const svc = hub.of(x.uid);
    const conns = onlineConns(hub, x.uid);
    if (x.op === "put") {
      const records = x.rows.map((r) => ({ key: keyOf(x.uid, r.gateway, r.messageId), at: r.at, value: r }));
      for (const id of conns) {
        try {
          await svc.pstore(id, NS, "PUT", "", { records, ttl_s: TTL_S });
          return { by: id };
        } catch (e) {
          warn("存", e);
        }
      }
      return next();
    }
    if (x.op === "get") {
      for (const id of conns) {
        try {
          const r = runRowOf(((await svc.pstore(id, NS, "GET", q({ key: keyOf(x.uid, x.gateway, x.messageId) }))).record as { value?: unknown } | undefined)?.value);
          if (r) return { by: id, rows: [r] };
        } catch (e) {
          if (!(e instanceof ApiFail && e.status === NOT_FOUND)) warn("取", e);
        }
      }
      return next();
    }
    if (x.op === "list") {
      let by: string | undefined;
      const got: RunRow[] = [];
      for (const id of conns) {
        try {
          got.push(...rowsOf((await svc.pstore(id, NS, "GET", q({ since: x.since, prefix: keyOf(x.uid, x.gateway, ""), limit: x.limit }))).records));
          by ??= id;
        } catch (e) {
          warn("列", e);
        }
      }
      const below = await next();
      if (!by) return below;
      // 同一条 hxoad 的为准 (Hub 表里的是还没迁走的旧版本)
      const seen = new Set<string>();
      const rows = [...got, ...(below.rows ?? [])].filter((r) => r.gateway === x.gateway && !seen.has(r.messageId) && !!seen.add(r.messageId));
      return { by, rows: rows.sort((a, b) => b.at - a.at).slice(0, x.limit) };
    }
    let by: string | undefined;
    for (const id of conns) {
      try {
        for (const g of x.gateways) await svc.pstore(id, NS, "DELETE", q({ prefix: keyOf(x.uid, g, "") }));
        by ??= id;
      } catch (e) {
        warn("删", e);
      }
    }
    const below = await next();
    return by ? { ...below, by } : below;
  },
};
