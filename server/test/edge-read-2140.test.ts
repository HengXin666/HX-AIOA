import assert from "node:assert/strict";
import { test } from "node:test";
import { ACCESS_PREFIX, EDGE_BOOT_HEADER } from "@hx-aioa/protocol";
import { signAccess } from "../src/accounts/crypto";
import { EdgeHits, edgeHitsOf, edgeNoteWrite, edgeReadViaWorker, type EdgeStore, HEADER_EDGE_HITS } from "../src/bus/edge-read";
import { fetchKey } from "../src/sql-meter-day";

// #2140: Web 启动读在 Worker 按会话复用 Hub 给过的 200 回应, 命中不进主 Hub
const SECRET = "s3cret";
const ORIGIN = "https://aioa.test";
const T0 = 1_800_000_000_000;
const HOUR = 3_600_000;
const UA = "Mozilla/5.0";
// node 里没有 Workers 的 timingSafeEqual (令牌验签用)
const subtle = crypto.subtle as SubtleCrypto & { timingSafeEqual?: (a: ArrayBufferView, b: ArrayBufferView) => boolean };
subtle.timingSafeEqual ??= (a, b) => Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)) === 0;

/** 按 Cache API 的样子存 Response (存一份副本, 取时再出副本); 过期交给被测代码按存入时刻判。 */
class FakeStore implements EdgeStore {
  readonly m = new Map<string, { body: ArrayBuffer; status: number; headers: [string, string][] }>();
  async match(key: RequestInfo | URL): Promise<Response | undefined> {
    const v = this.m.get(String(key));
    return v ? new Response(v.body.slice(0), { status: v.status, headers: v.headers }) : undefined;
  }
  async put(key: RequestInfo | URL, res: Response): Promise<void> {
    this.m.set(String(key), { body: await res.arrayBuffer(), status: res.status, headers: [...res.headers] });
  }
}

type Reply = { status?: number; body?: unknown; headers?: Record<string, string> };
function rig(reply: (path: string) => Reply = () => ({})) {
  const store = new FakeStore();
  const hits = new EdgeHits();
  const into: { key: string; hits: string | null }[] = [];
  let n = 0;
  const hub = {
    async fetch(req: Request): Promise<Response> {
      into.push({ key: fetchKey(req), hits: req.headers.get(HEADER_EDGE_HITS) });
      const r = reply(new URL(req.url).pathname);
      return Response.json(r.body ?? { n: n++ }, { status: r.status ?? 200, headers: r.headers });
    },
  };
  const token = (u = "u_a", s = "s_1", e = T0 + HOUR) => signAccess(SECRET, ACCESS_PREFIX, { u, s, e });
  const get = async (path: string, o: { tok?: string; boot?: boolean; now?: number; secret?: string } = {}) => {
    const url = new URL(ORIGIN + path);
    const h: Record<string, string> = { authorization: `Bearer ${o.tok ?? (await token())}`, "User-Agent": UA };
    if (o.boot !== false) h[EDGE_BOOT_HEADER] = "1";
    const req = new Request(url, { headers: h });
    const res = await edgeReadViaWorker(hub, req, url, new Headers(req.headers), "secret" in o ? o.secret : SECRET, { store, now: o.now ?? T0, deploy: "d1" }, hits);
    return res ? { status: res.status, body: (await res.json()) as Record<string, unknown>, edge: res.headers.get("X-Aioa-Edge"), cc: res.headers.get("Cache-Control") } : null;
  };
  const write = async (o: { tok?: string; now?: number } = {}) => {
    const req = new Request(ORIGIN + "/api/v1/settings", { method: "PATCH", headers: { authorization: `Bearer ${o.tok ?? (await token())}` }, body: "{}" });
    await edgeNoteWrite(req, SECRET, { store, now: o.now ?? T0 });
  };
  return { store, hits, into, hub, token, get, write };
}

test("启动头的设置读第二次在 Worker 命中, 不进 Hub; 进 Hub 的那次记 回落 edge_miss", async () => {
  const r = rig();
  const a = await r.get("/api/v1/settings");
  const b = await r.get("/api/v1/settings", { now: T0 + 5_000 });
  assert.deepEqual([a?.body, a?.edge], [{ n: 0 }, null]);
  assert.deepEqual([b?.body, b?.edge], [{ n: 0 }, "hit"], "第二次是 Hub 给过的那份");
  assert.deepEqual(r.into.map((x) => x.key), ["GET /api/v1/settings · 回落 edge_miss"], "只进了 Hub 一次");
  assert.equal(b?.cc, null, "命中回包不带存边缘用的 max-age");
});

test("过了 30 秒不再命中; 同会话非 GET 之后再读重新进 Hub", async () => {
  const r = rig();
  await r.get("/api/v1/settings");
  await r.get("/api/v1/settings", { now: T0 + 31_000 });
  assert.equal(r.into.length, 2, "启动读只存 30 秒");
  await r.write({ now: T0 + 32_000 });
  const c = await r.get("/api/v1/settings", { now: T0 + 33_000 });
  assert.deepEqual([c?.body, r.into.length], [{ n: 2 }, 3], "写版本升了, 之前存的不再命中");
  const d = await r.get("/api/v1/settings", { now: T0 + 34_000 });
  assert.deepEqual([d?.edge, r.into.length], ["hit", 3], "写之后存的照常命中");
});

test("别的用户与别的会话的令牌读不到这份", async () => {
  const r = rig();
  await r.get("/api/v1/chats/g1/members");
  await r.get("/api/v1/chats/g1/members", { tok: await r.token("u_b", "s_9") });
  await r.get("/api/v1/chats/g1/members", { tok: await r.token("u_a", "s_2") });
  assert.equal(r.into.length, 3, "用户或会话不同都进 Hub");
  await r.write({ tok: await r.token("u_b", "s_9") });
  const mine = await r.get("/api/v1/chats/g1/members", { now: T0 + 1_000 });
  assert.equal(mine?.edge, "hit", "别人的写不动我的写版本");
});

test("没密钥, 没令牌, 令牌过期或伪造, 没启动头, 不在名单: 返回 null 照原路, 不进缓存", async () => {
  const r = rig();
  assert.equal(await r.get("/api/v1/settings", { secret: undefined }), null);
  assert.equal(await r.get("/api/v1/settings", { tok: "ctx_abc" }), null);
  assert.equal(await r.get("/api/v1/settings", { tok: await r.token("u_a", "s_1", T0 - 1) }), null);
  assert.equal(await r.get("/api/v1/settings", { tok: (await r.token()).slice(0, -2) + "00" }), null);
  assert.equal(await r.get("/api/v1/settings", { boot: false }), null, "推送帧触发的重取不带启动头, 要新的");
  assert.equal(await r.get("/api/v1/chats"), null, "GET /chats 不缓存");
  assert.equal(await r.get("/api/v1/chats/g1/ctx"), null, "ctx 有网关实时在线, 不缓存");
  assert.deepEqual([r.into.length, r.store.m.size], [0, 0]);
});

test("非 200 不存; 带 Set-Cookie 不存", async () => {
  const r = rig((p) => (p.endsWith("/settings") ? { status: 403, body: { error: "无权" } } : { headers: { "Set-Cookie": "a=1" } }));
  await r.get("/api/v1/settings");
  await r.get("/api/v1/settings");
  await r.get("/api/v1/plugin-contrib/commands");
  await r.get("/api/v1/plugin-contrib/commands");
  assert.deepEqual([r.into.length, r.store.m.size], [4, 0]);
});

test("头像不带启动头也命中; 直链按到期时刻存, 剩得短不存", async () => {
  const soon = T0 + 30_000;
  const later = T0 + 20 * 60_000;
  const r = rig((p) => (p.startsWith("/api/v1/files/f_short") ? { body: { url: "x", expires: soon } } : p.startsWith("/api/v1/files/") ? { body: { url: "y", expires: later } } : {}));
  await r.get("/api/v1/avatars/av1", { boot: false });
  const av = await r.get("/api/v1/avatars/av1", { boot: false, now: T0 + 12 * HOUR, tok: await r.token("u_a", "s_1", T0 + 13 * HOUR) });
  assert.equal(av?.edge, "hit", "头像按 id 存 1 天");
  await r.get("/api/v1/files/f_short/link", { boot: false });
  await r.get("/api/v1/files/f_short/link", { boot: false, now: T0 + 1_000 });
  await r.get("/api/v1/files/f_long/link", { boot: false });
  const l2 = await r.get("/api/v1/files/f_long/link", { boot: false, now: T0 + 9 * 60_000 });
  const l3 = await r.get("/api/v1/files/f_long/link", { boot: false, now: T0 + 11 * 60_000 });
  assert.deepEqual([l2?.edge, l3?.edge], ["hit", null], "最长存 10 分钟");
  assert.equal(r.into.filter((x) => x.key.endsWith("/link · 回落 edge_miss")).length, 4, "剩 30 秒的直链每次都进 Hub");
});

test("命中数捎在下一次进 Hub 的请求上, Hub 计量只认名单里的路由", async () => {
  const r = rig();
  await r.get("/api/v1/settings");
  await r.get("/api/v1/settings", { now: T0 + 1_000 });
  await r.get("/api/v1/settings", { now: T0 + 2_000 });
  await r.get("/api/v1/plugin-contrib/commands", { now: T0 + 3_000 });
  const sent = r.into.at(-1)?.hits ?? null;
  assert.deepEqual(JSON.parse(sent ?? "null"), { "GET /api/v1/settings": 2 });
  const req = new Request(ORIGIN, { headers: { [HEADER_EDGE_HITS]: JSON.stringify({ "GET /api/v1/settings": 2, "GET /api/v1/x": 5, "GET /api/v1/chats/{channel}/members": -1 }) } });
  assert.deepEqual(edgeHitsOf(req), [["edge hit · GET /api/v1/settings", 2]]);
  assert.deepEqual(edgeHitsOf(new Request(ORIGIN, { headers: { [HEADER_EDGE_HITS]: "{bad" } })), []);
  assert.equal(r.into.at(-1)?.key, "GET /api/v1/plugin-contrib/commands · 回落 edge_miss");
});
