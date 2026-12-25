import type { VpsStoreReq, VpsStoreRes, VpsStoreRow } from "../src/feed-store";
import type { Core } from "../src/core";

// hxoad pstore 永久命名空间的假实现 (#1441): rev = max(现在, 上一个 + 1), 带 rev 原样落; list 按 rev 升序, seg 按 ␟ 分段比 (空段通配, 短模式比前缀)
const SEP = "\u001f";
const segOk = (key: string, seg: string) => {
  const k = key.split(SEP);
  return seg.split(SEP).every((p, i) => p === "" || k[i] === p);
};

export function fakeVps(now: () => number = () => Date.now()) {
  const spaces = new Map<string, { rows: Map<string, { value: unknown; rev: number }>; last: number }>();
  const calls: { ns: string; req: VpsStoreReq }[] = [];
  const state = { down: false };
  const space = (ns: string) => spaces.get(ns) ?? spaces.set(ns, { rows: new Map(), last: 0 }).get(ns)!;
  const listOf = (ns: string): VpsStoreRow[] => [...space(ns).rows].map(([key, r]) => ({ key, value: structuredClone(r.value), rev: r.rev })).sort((a, b) => a.rev - b.rev);
  function run(ns: string, req: VpsStoreReq): VpsStoreRes {
    const s = space(ns);
    if (req.op === "get") return { records: listOf(ns).filter((r) => req.keys.includes(r.key)) };
    if (req.op === "put") {
      const revs = req.records.map((r) => {
        const rev = r.rev ?? Math.max(now(), s.last + 1);
        s.last = Math.max(s.last, rev);
        s.rows.set(r.key, { value: structuredClone(r.value), rev });
        return rev;
      });
      return { revs, n: revs.length };
    }
    if (req.op === "list") {
      const all = listOf(ns).filter((r) => r.rev > req.since && segOk(r.key, req.seg));
      return { records: all.slice(0, req.limit), more: all.length > req.limit };
    }
    const gone = [...s.rows.keys()].filter((k) => segOk(k, req.seg));
    for (const k of gone) s.rows.delete(k);
    return { n: gone.length };
  }
  const aspect = {
    plugin: "hxoa",
    run: async (x: { ns: string; req: VpsStoreReq }, next: () => Promise<VpsStoreRes>) => {
      calls.push({ ns: x.ns, req: x.req });
      return state.down ? next() : run(x.ns, x.req);
    },
  };
  /** 把假 VPS 接到 core 的切点 store.vps.call 上。 */
  const attach = (core: Core) => Object.assign(core, { l2a: { ...(core.l2a ?? {}), aspects: (p: string) => (p === "store.vps.call" ? [aspect] : []) } });
  return { state, calls, rows: listOf, attach };
}
