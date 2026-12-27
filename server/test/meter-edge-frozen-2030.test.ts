import assert from "node:assert/strict";
import { test } from "node:test";
import { PERSIST_MS, type Saved, SqlMeter } from "../src/sql-meter";
import { edgeFrozen, edgePair } from "../src/sql-meter-day";
import { memSql } from "./sql";

// #2030: 每个入口写边缘那份时整份 (约 1 MB, 小时桶占七成多) 都重写; 早于上一整点的小时桶拆到另一格, 变了才写。
// 冷唤醒接上的数与整份写时逐字一致; 那格没了就从库里那份补早的小时, 不丢

const H = 3_600_000;
const NOW = Date.parse("2026-12-27T03:10:00Z");

function world() {
  const cache = new Map<string, string>();
  const puts: { url: string; bytes: number }[] = [];
  const raw = {
    get: async (u: string) => {
      const v = cache.get(u);
      return v ? (JSON.parse(v) as Saved) : null;
    },
    put: async (u: string, s: Saved) => {
      const v = JSON.stringify(s);
      puts.push({ url: u, bytes: v.length });
      cache.set(u, v);
    },
  };
  const kv = new Map<string, unknown>();
  const storage = () => ({ sql: memSql(), get: async (k: string) => structuredClone(kv.get(k)), put: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async () => true }) as unknown as DurableObjectStorage;
  const meter = (split: boolean) => new SqlMeter(PERSIST_MS, split ? edgeFrozen(edgePair(raw), raw) : edgePair(raw));
  const run = async (m: SqlMeter, at: number[]) => {
    const s = m.wrap(storage());
    for (const t of at) {
      const call = m.enter(`x${Math.floor(t / H) % 24}`, t);
      await s.get("k");
      m.span(call, t + 10);
      await m.leave(t + 10);
    }
    return m;
  };
  return { cache, puts, kv, meter, run };
}

// 三个小时各 20 个入口, 第四个小时再 5 个
const times = [...[0, 1, 2].flatMap((h) => Array.from({ length: 20 }, (_, i) => NOW - (3 - h) * H + i * 60_000)), ...Array.from({ length: 5 }, (_, i) => NOW + i * 1000)];

test("#2030 拆格后冷唤醒接上的报表与整份写逐字一致, 早的小时那格只在变了时写", async () => {
  const a = world();
  const b = world();
  await a.run(a.meter(false), times);
  await b.run(b.meter(true), times);
  const at = NOW + 60_000;
  const ra = await (await a.run(a.meter(false), [at])).report(at + 100);
  const rb = await (await b.run(b.meter(true), [at])).report(at + 100);
  assert.deepEqual(rb.hours, ra.hours);
  assert.deepEqual(rb.entries, ra.entries);
  assert.equal(rb.restores?.edge, 1);
  assert.equal(rb.gaps, undefined);
  const frozenPuts = b.puts.filter((p) => p.url.endsWith("~h")).length;
  assert.ok(frozenPuts <= 6, `早的小时那格只在跨整点时重写: ${frozenPuts} 次`);
  assert.ok(frozenPuts < b.puts.length / 5);
});

test("#2030 早的小时那格没了: 从库里那份补上早的小时, 最近的照边缘", async () => {
  const b = world();
  await b.run(b.meter(true), times);
  for (const k of [...b.cache.keys()]) if (k.endsWith("~h")) b.cache.delete(k);
  const at = NOW + 60_000;
  const r = await (await b.run(b.meter(true), [at])).report(at + 100);
  assert.equal(r.restores?.edge, 1, "仍从边缘接");
  const ref = world();
  await ref.run(ref.meter(false), times);
  const full = await (await ref.run(ref.meter(false), [at])).report(at + 100);
  const early = (rr: typeof r) => rr.hours.filter((h) => h.at < Math.floor(NOW / H) * H - H).map((h) => h.at);
  assert.deepEqual(early(r), early(full), "早的小时都在 (来自库里那份)");
  assert.deepEqual(r.entries, full.entries);
});
