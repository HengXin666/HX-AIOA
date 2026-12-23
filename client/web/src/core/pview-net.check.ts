// 客户端出网 (#1097) 自测: node --import tsx src/core/pview-net.check.ts (不进应用包)
import { freshFetches, pullOne } from "./pview-net";

function ok(cond: unknown, what: string): void {
  if (!cond) throw new Error(`失败: ${what}`);
}

const seen: RequestInit[] = [];
const good = (async (_u: string, init: RequestInit) => (seen.push(init), new Response('{"a":1}', { status: 200 }))) as unknown as typeof fetch;
const r = await pullOne({ key: "b1", url: "https://api.bgm.tv/calendar" }, good);
ok(r.ok && r.body === '{"a":1}' && r.status === 200, "取到就带回原文");
ok(seen[0]?.credentials === "omit" && seen[0]?.signal, "不带 cookie, 带超时");
const bad = (async () => new Response("no", { status: 503 })) as unknown as typeof fetch;
const b = await pullOne({ key: "b2", url: "https://x" }, bad);
ok(!b.ok && b.status === 503 && b.body === undefined, "非 2xx 不带回包, 交给服务端兜底");
const down = (async () => {
  throw new TypeError("Failed to fetch");
}) as unknown as typeof fetch;
const d = await pullOne({ key: "b3", url: "https://x" }, down);
ok(!d.ok && d.status === 0, "网络不通 status 0");
const started = new Set<string>();
ok(freshFetches([{ key: "k1", url: "https://x" }], started).length === 1, "第一次取");
ok(freshFetches([{ key: "k1", url: "https://x" }, { key: "k2", url: "https://y" }], started).map((f) => f.key).join() === "k2", "同一 key 只取一次");
console.log("pview-net 自测通过");
