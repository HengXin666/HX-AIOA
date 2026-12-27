import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import type { Core } from "../src/core";
import { ApiFail } from "../src/http";
import { handleHxoaPush } from "../src/hxoa/push";
import { HEADER_HXOA_NEXT } from "../src/hxoa/push-live";
import { PushWorkerCache, hxoaPushViaWorker } from "../src/hxoa/push-worker";
import { fetchKey } from "../src/sql-meter-day";
import { ORIGIN, T0, beat, setup, tokenEv } from "./hxoa-push-harness";

// #1806: hxoad 推送在 Worker 先验签, 内容没变的心跳与只动在线点的令牌事件不进主 DO
const KEEP = 600;
const MIN = 60_000;
const kbeat = (at: number, lanes: unknown[] = [], online = ["c3d4"]) => ({ ...beat(at, lanes, online), keepalive: KEEP });
const lane = (step: string) => ({ tok: "c3d4", label: "hark", agent: "impl", ws: "a1b2", state: "working", last: new Date(T0).toISOString(), step, step_title: `第 ${step} 步` });

/** 真 Hub (harness) 前面套 Worker: 假存根按同一时钟调 handleHxoaPush, 记进了几次主 DO。 */
async function rig() {
  const t = await setup();
  const cache = new PushWorkerCache();
  const into: { ask: boolean; at: number; key: string }[] = [];
  let clock = T0;
  const hub = {
    async fetch(req: Request): Promise<Response> {
      into.push({ ask: req.headers.get(HEADER_HXOA_NEXT) === "1", at: clock, key: fetchKey(req) });
      try {
        return await handleHxoaPush(t.core as Core, req, t.conn, clock);
      } catch (e) {
        if (e instanceof ApiFail) return Response.json({ error: e.message }, { status: e.status });
        throw e;
      }
    },
  };
  const send = async (body: unknown, at: number, o: { secret?: string; cache?: PushWorkerCache; key?: string } = {}) => {
    clock = at;
    const raw = JSON.stringify(body);
    const sig = "sha256=" + createHmac("sha256", o.secret ?? t.f.push!.secret!).update(raw).digest("hex");
    const url = new URL(`${ORIGIN}/api/v1/hxoa/${t.conn}/push`);
    const req = new Request(url, { method: "POST", body: raw, headers: { "X-Hxoa-Signature": sig, "X-Hxoa-Event": (body as { type: string }).type } });
    const res = (await hxoaPushViaWorker(hub, req, url, new Headers(req.headers), o.cache ?? cache, at, o.key))!;
    return { status: res.status, body: (await res.json()) as Record<string, unknown>, leaked: res.headers.has(HEADER_HXOA_NEXT), retry: res.headers.get("Retry-After") };
  };
  const ws = t.connect({ uid: "u_in", member: true }) as unknown as { frames: { t: string }[] };
  const frames = () => ws.frames.filter((f) => f.t === "workspace_update").length;
  return { ...t, cache, into, send, frames };
}

test("没记着照原路进 Hub 并记下密钥 (回包头剥掉); 记着后指纹没变的心跳 Worker 答 200 不进 Hub", async () => {
  const r = await rig();
  const first = await r.send(kbeat(T0), T0);
  assert.deepEqual([first.body, first.leaked], [{ ok: true }, false], "Hub 交的密钥头不出 Worker");
  assert.equal(r.cache.get(r.conn)?.secret, r.f.push!.secret);
  assert.deepEqual(r.into.map((x) => x.ask), [true], "第一条照原路进 Hub, 带内部头问密钥");
  const again = await r.send(kbeat(T0), T0);
  assert.deepEqual([again.body, again.leaked], [{ ok: true, ignored: "replay" }, false], "同一条再来 Worker 当重放");
  const got = await r.send(kbeat(T0 + MIN), T0 + MIN);
  assert.deepEqual([got.status, got.body, got.leaked], [200, { ok: true }, false]);
  assert.equal(r.into.length, 1, "重放与只有 at 变了的心跳都在 Worker 答, 不进 Hub");
  assert.equal(r.hub.live.beatAt(r.conn), T0, "Hub 没收到被吞的心跳");
});

test("指纹变了 (换步, 步骤名) 当拍进 Hub, 进度与工作区帧立刻更新; 只有在线集合变了缓一拍", async () => {
  const r = await rig();
  await r.send(kbeat(T0, [lane("1/3")]), T0);
  await r.send(kbeat(T0 + MIN, [lane("1/3")]), T0 + MIN);
  const n = r.into.length;
  const f = r.frames();
  await r.send(kbeat(T0 + 2 * MIN, [lane("2/3")]), T0 + 2 * MIN);
  assert.equal(r.into.length, n + 1, "换步当拍进 Hub, 不等");
  assert.equal(r.hub.live.lane(r.conn, "c3d4", T0 + 2 * MIN)?.lane.step?.done, 2);
  assert.equal(r.hub.live.lane(r.conn, "c3d4", T0 + 2 * MIN)?.title, "第 2/3 步");
  assert.equal(r.frames(), f + 1, "工作区帧当拍发");
  const held = await r.send(kbeat(T0 + 3 * MIN, [lane("2/3")], ["c3d4", "e5e6"]), T0 + 3 * MIN);
  assert.deepEqual([held.status, held.body, held.retry], [429, { ok: false, deferred: "online" }, "60"], "只有在线集合变了缓一拍");
  assert.equal(r.into.length, n + 1);
  await r.send(kbeat(T0 + 4 * MIN, [lane("2/3")], ["c3d4", "e5e6"]), T0 + 4 * MIN);
  assert.equal(r.into.length, n + 2, "下一拍在线集合还是新的, 进 Hub");
  assert.deepEqual(r.hub.live.beatWs(r.conn, T0 + 4 * MIN), ["a1b2"]);
});

test("验签不过, 格式不对照原路进 Hub (Hub 回 401 / 400), 记着的作废", async () => {
  const r = await rig();
  await r.send(kbeat(T0), T0);
  const bad = await r.send(kbeat(T0 + MIN), T0 + MIN, { secret: "x".repeat(64) });
  assert.equal(bad.status, 401);
  assert.equal(r.into.length, 2, "签名不对交 Hub 判");
  await r.send(kbeat(T0 + 2 * MIN), T0 + 2 * MIN);
  assert.equal(r.into.length, 3, "作废后下一条照原路进 Hub 重新记");
  assert.equal((await r.send({ type: "nope", at: new Date(T0 + 3 * MIN).toISOString() }, T0 + 3 * MIN)).status, 400);
  assert.equal(r.into.length, 4);
});

test("吞心跳不会让在线变离线: Hub 上次收到超过 180 秒就放一条进 Hub; 20 分钟每分钟一条, 在线一直是 online", async () => {
  const r = await rig();
  for (let i = 0; i <= 20; i++) {
    const at = T0 + i * MIN;
    await r.send(kbeat(at), at);
    assert.equal(r.hub.live.presence(r.conn, at + MIN - 1), "online", `第 ${i} 分钟`);
  }
  const gaps = r.into.slice(1).map((x, i) => x.at - r.into[i]!.at);
  assert.ok(gaps.every((g) => g <= 4 * MIN), `进 Hub 的间隔不超过 4 分钟: ${gaps.join(",")}`);
  assert.ok(r.into.length <= 7, `21 条心跳最多进 Hub 7 条, 实际 ${r.into.length}`);
});

test("跨实例: 与本实例上一条心跳差满两拍 (中间可能落到别的实例) 不吞; 旧 hxoad 不带保活一条不吞", async () => {
  const r = await rig();
  await r.send(kbeat(T0), T0);
  await r.send(kbeat(T0 + 2 * MIN), T0 + 2 * MIN);
  assert.equal(r.into.length, 2, "差 120 秒照原路进 Hub");
  const old = await rig();
  for (let i = 0; i < 4; i++) await old.send(beat(T0 + i * MIN), T0 + i * MIN);
  assert.equal(old.into.length, 4, "判离线只宽限 3 分钟的旧 hxoad 心跳全进 Hub");
});

test("不带保活的 hxoad (每分钟推心跳): connected / offline 照样并进下一次心跳, 在线不受影响; Hub 3 分钟没收过就照原路进", async () => {
  const r = await rig();
  await r.send(beat(T0), T0);
  await r.send(tokenEv(T0 + 1000, "offline", "c3d4"), T0 + 1000);
  await r.send(tokenEv(T0 + 2000, "connected", "e5e6", "codex"), T0 + 2000);
  assert.equal(r.into.length, 1, "只动在线点的令牌事件不进 Hub");
  assert.equal((await r.send(beat(T0 + MIN, [], ["e5e6"]), T0 + MIN)).status, 429, "同一拍的心跳只有在线点变, 缓一拍 (#1812)");
  await r.send(beat(T0 + 2 * MIN, [], ["e5e6"]), T0 + 2 * MIN);
  assert.equal(r.into.length, 2, "下一拍带上在线变化进 Hub");
  assert.equal(r.hub.live.presence(r.conn, T0 + 2 * MIN + 1000), "online");
  await r.send(tokenEv(T0 + 2 * MIN + 181_000, "offline", "e5e6", "codex"), T0 + 2 * MIN + 181_000);
  assert.equal(r.into.length, 3, "Hub 超过 3 分钟没收过这台, 令牌事件照原路进 Hub");
});

test("令牌事件: connected / offline / bye 并进下一次心跳 (在线点最多晚约 60 秒); created / deleted 当拍进 Hub; 同一条重放去重", async () => {
  const r = await rig();
  await r.send(kbeat(T0), T0);
  const n = r.into.length;
  for (const [i, ev] of ["connected", "offline", "bye"].entries()) assert.deepEqual((await r.send(tokenEv(T0 + 1000 + i, ev, "e5e6", "codex"), T0 + 1000 + i)).body, { ok: true });
  assert.equal(r.into.length, n, "只动在线点的令牌事件不进 Hub");
  assert.deepEqual((await r.send(tokenEv(T0 + 1000, "connected", "e5e6", "codex"), T0 + 2000)).body, { ok: true, ignored: "replay" });
  await r.send(tokenEv(T0 + 3000, "created", "a7a8", "claude"), T0 + 3000);
  await r.send(tokenEv(T0 + 4000, "deleted", "a7a8", "claude"), T0 + 4000);
  assert.equal(r.into.length, n + 2, "名单变化当拍进 Hub");
  assert.equal((await r.send(kbeat(T0 + MIN, [], ["c3d4", "e5e6"]), T0 + MIN)).status, 429, "同一拍的心跳只有在线点变, 缓一拍");
  await r.send(kbeat(T0 + 2 * MIN, [], ["c3d4", "e5e6"]), T0 + 2 * MIN);
  assert.equal(r.into.length, n + 3, "下一拍带上在线变化进 Hub, 在线点最多晚约 60 秒");
  assert.deepEqual(r.hub.live.beatWs(r.conn, T0 + 2 * MIN), ["a1b2"]);
});

test("Hub 只在 Worker 问时交密钥, 有节流攒下的进度卡时不交 (下一条照进 Hub 补发)", async () => {
  const r = await rig();
  const raw = JSON.stringify(kbeat(T0));
  const sig = "sha256=" + createHmac("sha256", r.f.push!.secret!).update(raw).digest("hex");
  const plain = new Request(`${ORIGIN}/api/v1/hxoa/${r.conn}/push`, { method: "POST", body: raw, headers: { "X-Hxoa-Signature": sig, "X-Hxoa-Event": "heartbeat" } });
  assert.equal((await handleHxoaPush(r.core as Core, plain, r.conn, T0)).headers.has(HEADER_HXOA_NEXT), false, "不问不交");
  Object.assign(r.hub.cards, { dirtyIn: () => true });
  await r.send(kbeat(T0 + MIN), T0 + MIN);
  await r.send(kbeat(T0 + 2 * MIN), T0 + 2 * MIN);
  assert.equal(r.into.length, 2, "dirty 时每条都进 Hub");
});

test("在线点缓一拍 (#1812): 变回去就吞, 期间换步当拍进, 不连缓两拍, 落到没看到上一拍的实例照原路进", async () => {
  const r = await rig();
  const two = ["c3d4", "e5e6"];
  await r.send(kbeat(T0, [lane("1/3")]), T0);
  assert.equal((await r.send(kbeat(T0 + MIN, [lane("1/3")], two), T0 + MIN)).status, 429);
  assert.deepEqual((await r.send(kbeat(T0 + 2 * MIN, [lane("1/3")]), T0 + 2 * MIN)).body, { ok: true }, "在线点又变回去, 和 Hub 的一样, 吞掉");
  assert.equal(r.into.length, 1, "一闪而过的在线点一次都没进 Hub");
  assert.equal((await r.send(kbeat(T0 + 3 * MIN, [lane("1/3")], two), T0 + 3 * MIN)).status, 429);
  const f = r.frames();
  await r.send(kbeat(T0 + 3 * MIN + 20_000, [lane("2/3")], two), T0 + 3 * MIN + 20_000);
  assert.equal(r.into.length, 2, "缓着的时候换步, 当拍进 Hub, 顺带在线点");
  assert.equal(r.frames(), f + 1);
  const t = T0 + 4 * MIN + 20_000;
  assert.equal((await r.send(kbeat(t, [lane("2/3")]), t)).status, 429, "进过 Hub 后又可以缓");
  assert.equal((await r.send(kbeat(t + MIN, [lane("2/3")], ["e5e6"]), t + MIN)).status, 200, "上一拍缓过, 这一拍不再缓");
  assert.equal(r.into.length, 3);
  const other = new PushWorkerCache();
  await r.send(kbeat(t + 2 * MIN, [lane("2/3")]), t + 2 * MIN, { cache: other });
  assert.equal((await r.send(kbeat(t + 3 * MIN, [lane("2/3")], two), t + 3 * MIN)).status, 200, "本实例差满两拍没看到, 不缓, 照原路进");
  assert.equal(r.into.length, 5);
});

test("不带保活的 hxoad 也缓一拍: Hub 两次收到之间不超过约 150 秒, 一直在线; Hub 不新鲜时只有在线点变也当拍进", async () => {
  const old = await rig();
  const two = ["c3d4", "e5e6"];
  await old.send(beat(T0), T0);
  assert.equal((await old.send(beat(T0 + MIN, [], two), T0 + MIN)).status, 429);
  assert.equal(old.hub.live.presence(old.conn, T0 + 2 * MIN - 1), "online");
  assert.equal((await old.send(beat(T0 + 2 * MIN, [], two), T0 + 2 * MIN)).status, 200);
  assert.equal((await old.send(beat(T0 + 3 * MIN, [], two), T0 + 3 * MIN)).status, 200, "不带保活的没变心跳照旧进 Hub");
  assert.equal(old.into.length, 3);
  const r = await rig();
  for (let i = 0; i <= 3; i++) await r.send(kbeat(T0 + i * MIN), T0 + i * MIN);
  assert.equal(r.into.length, 1, "180 秒内没变的心跳都吞");
  const at = T0 + 3 * MIN + 40_000;
  assert.equal((await r.send(kbeat(at, [], ["c3d4", "e5e6"]), at)).status, 200, "带保活的 Hub 超过 180 秒没收到, 在线点变了当拍进");
  assert.equal(r.into.length, 2);
});

test("进 Hub 的推送按原因与连接记计量入口 (#23241): 冷实例 miss, 换步 step, 代理状态变 lane, 工作区名单变 ws, 旧 hxoad 不带保活 nokeep, 跨实例 unchained, 签名不对 sig", async () => {
  const r = await rig();
  const conn = r.conn.replace(/[^\w-]/g, "").slice(0, 8);
  const why = () => r.into.at(-1)!.key.match(/回落 (push_\w+) · (\S+)$/)?.slice(1);
  await r.send(kbeat(T0, [lane("1/3")]), T0);
  assert.deepEqual(why(), ["push_miss", conn]);
  await r.send(kbeat(T0 + MIN, [lane("2/3")]), T0 + MIN);
  assert.deepEqual(why(), ["push_step", conn], "只换步");
  await r.send(kbeat(T0 + 2 * MIN, [{ ...lane("2/3"), state: "idle" }]), T0 + 2 * MIN);
  assert.deepEqual(why(), ["push_lane", conn], "代理状态变了");
  const ws2 = kbeat(T0 + 3 * MIN, [{ ...lane("2/3"), state: "idle" }]);
  await r.send({ ...ws2, workspaces: [...ws2.workspaces, { id: "z9z9", name: "新库", tokens: 0, online: [] }] }, T0 + 3 * MIN);
  assert.deepEqual(why(), ["push_ws", conn], "工作区名单变了");
  await r.send(kbeat(T0 + 6 * MIN, [lane("2/3")]), T0 + 6 * MIN);
  assert.deepEqual(why(), ["push_unchained", conn]);
  await r.send(beat(T0 + 7 * MIN, [lane("2/3")], ["c3d4"]), T0 + 7 * MIN);
  await r.send(beat(T0 + 8 * MIN, [lane("2/3")], ["c3d4"]), T0 + 8 * MIN);
  assert.deepEqual(why(), ["push_nokeep", conn]);
  await r.send(kbeat(T0 + 9 * MIN), T0 + 9 * MIN, { secret: "x".repeat(64) });
  assert.deepEqual(why(), ["push_sig", conn]);
});

/** 假边缘缓存: 同机房实例共用的一份。 */
function fakeEdge() {
  const m = new Map<string, string>();
  const edge = {
    match: async (u: RequestInfo | URL) => (m.has(String(u)) ? new Response(m.get(String(u))) : undefined),
    put: async (u: RequestInfo | URL, r: Response) => void m.set(String(u), await r.text()),
    delete: async (u: RequestInfo | URL) => m.delete(String(u)),
  } as unknown as Pick<Cache, "match" | "put" | "delete">;
  return { m, edge: () => edge };
}

test("跨实例 (#23241): 密钥与上一拍指纹存边缘 (密钥封存), 换了实例的心跳不再 push_miss 进 Hub; 签名不对连边缘一起作废", async () => {
  const r = await rig();
  const e = fakeEdge();
  const KEY = "k".repeat(32);
  const a = new PushWorkerCache(256, e.edge);
  await r.send(kbeat(T0), T0, { cache: a, key: KEY });
  assert.equal(r.into.length, 1);
  const row = [...e.m.values()][0]!;
  assert.ok(!row.includes(r.f.push!.secret!), "边缘里的密钥是封存过的");
  const b = new PushWorkerCache(256, e.edge);
  const got = await r.send(kbeat(T0 + MIN), T0 + MIN, { cache: b, key: KEY });
  assert.deepEqual([got.status, got.body], [200, { ok: true }]);
  assert.equal(r.into.length, 1, "新实例从边缘取到密钥与指纹, 没变的心跳在 Worker 答");
  const c = new PushWorkerCache(256, e.edge);
  await r.send(kbeat(T0 + 2 * MIN), T0 + 2 * MIN, { cache: c });
  assert.equal(r.into.length, 2, "没有 secret 的不碰边缘, 照原路");
  await r.send(kbeat(T0 + 3 * MIN), T0 + 3 * MIN, { cache: b, key: KEY, secret: "x".repeat(64) });
  assert.equal(e.m.size, 0, "签名不对边缘那份也删");
});
