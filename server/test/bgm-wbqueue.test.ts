import assert from "node:assert/strict";
import { test } from "node:test";
import { memSql } from "./sql";

const { BgmClient, BgmError, retryAfterOf } = await import("../src/bgm/client");
const { BgmService } = await import("../src/bgm/service");
const { BgmStore } = await import("../src/bgm/store");
const { BgmEpisodes } = await import("../src/bgm/episodes");
const { WriteBack, backoffOf, verdictOf } = await import("../src/bgm/writeback");
const { actPage, renderPage } = await import("../src/bgm/view");
const { retryDue } = await import("../src/bgm/outbox");
const { expectView } = await import("./expect-view");
const { WB_INFLIGHT_MS, WB_MAX_TRIES, WRITE_TIMEOUT_MS } = await import("../src/bgm/constants");

// 主人: "bgm.tv 经常未响应, 写不上数据"。写回进持久队列, 没写上按退避自动重试, 界面逐条显示状态
const U = "u-owner";
const PAT = "pat-secret-123";
const SID = 400602;
const EPS = 12;
const T0 = Date.UTC(2026, 11, 29, 4);
const epId = (i: number) => 9000 + i;
type Mode = "ok" | "timeout" | "429" | "401" | "502" | "422";

/** 假 bgm: 写请求按 mode 回; slow 时卡在闸门, open 后才回。 */
function fakeBgm() {
  const st = { mode: "ok" as Mode, watched: 4, writes: [] as string[], gate: Promise.resolve(), open: () => {}, retryAfter: "" };
  const ok = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    if (method !== "GET") {
      await st.gate;
      st.writes.push(`${method} ${url.pathname}`);
      if (st.mode === "timeout") throw new DOMException("超时", "TimeoutError");
      if (st.mode === "429") return new Response("{}", { status: 429, headers: st.retryAfter ? { "Retry-After": st.retryAfter } : {} });
      if (st.mode !== "ok") return new Response("{}", { status: Number(st.mode) });
      if (method === "PATCH" && url.pathname.endsWith("/episodes")) st.watched = Math.max(st.watched, ...(JSON.parse(String(init?.body)) as { episode_id: number[] }).episode_id.map((id) => id - 9000));
      return new Response(null, { status: 204 });
    }
    if (url.pathname === "/calendar") return ok([]);
    if (url.pathname === "/v0/me") return ok({ username: "loli" });
    if (url.pathname === "/v0/users/loli/collections") return ok({ total: 1, data: [{ subject: { id: SID, name: "Frieren", name_cn: "葬送的芙莉莲", eps: EPS }, type: 3, ep_status: st.watched, rate: 0, updated_at: "2026-12-01" }] });
    if (url.pathname === `/v0/users/loli/collections/${SID}`) return ok({ subject_id: SID, type: 3, ep_status: st.watched, rate: 0 });
    if (url.pathname === `/v0/users/-/collections/${SID}/episodes`) return ok({ total: EPS, data: Array.from({ length: EPS }, (_, k) => ({ episode: { id: epId(k + 1), type: 0, sort: k + 1 }, type: k + 1 <= st.watched ? 2 : 0 })) });
    return new Response("{}", { status: 404 });
  };
  const close = () => {
    st.gate = new Promise((r) => (st.open = r));
  };
  return { fetch: fetch as typeof globalThis.fetch, st, close };
}

/** 同一个库可以建第二个服务 (等于 DO 重启后重新 create)。 */
function build(sql: SqlStorage, bgm: ReturnType<typeof fakeBgm>, clock: { now: number }) {
  const now = () => clock.now;
  const store = new BgmStore(sql, { link: "l", state: "s", cache: "c", pending: "p", want: "w", review: "r" });
  const client = new BgmClient(bgm.fetch);
  const timeouts: number[] = [];
  const call = client.call.bind(client);
  client.call = (url, init, token, empty, timeout) => (init?.method && timeouts.push(timeout ?? 0), call(url, init, token, empty, timeout));
  const svc = new BgmService(store, client, { secret: "k", app: null, now });
  svc.eps = new BgmEpisodes(sql, "e", svc, now);
  svc.wb = new WriteBack(sql, "wb", now);
  const jobs: Promise<unknown>[] = [];
  const armed: number[] = [];
  svc.later = (job) => void jobs.push(job);
  svc.arm = (at) => void armed.push(at);
  const drain = async () => {
    while (jobs.length) await jobs.shift();
  };
  return { svc, store, drain, armed, timeouts };
}

async function setup(mode: Mode = "ok") {
  const bgm = fakeBgm();
  const sql = memSql();
  const clock = { now: T0 };
  const b = build(sql, bgm, clock);
  await actPage(b.svc, U, "pat", { token: PAT });
  bgm.st.mode = mode;
  return { ...b, bgm, sql, clock };
}

const row = (svc: InstanceType<typeof BgmService>, kind: "p" | "w" | "r" | "e", id = SID) => svc.wb!.row(U, kind, id);
const home = async (svc: InstanceType<typeof BgmService>, now: number) => {
  const v = await renderPage(svc, U, now);
  expectView(v, { slot: "space.panel" });
  return JSON.stringify(v.nodes);
};

test("bgm 写回队列: 退避 15 秒起翻倍封顶 6 小时; 分类 401 等授权, 429 至少等 Retry-After, 网络与 5xx 重试, 别的 4xx 与试满算失败", () => {
  assert.deepEqual([1, 2, 3, 12].map(backoffOf), [15_000, 30_000, 60_000, 6 * 3_600_000]);
  assert.deepEqual(verdictOf(new BgmError(401, "x"), 1, T0), { state: "auth", next: 0 });
  assert.deepEqual(verdictOf(new BgmError(429, "x", 120_000), 1, T0), { state: "wait", next: T0 + 120_000 });
  assert.deepEqual(verdictOf(new BgmError(429, "x"), 2, T0), { state: "wait", next: T0 + 30_000 });
  assert.deepEqual(verdictOf(new BgmError(0, "x"), 1, T0), { state: "wait", next: T0 + 15_000 });
  assert.deepEqual(verdictOf(new BgmError(503, "x"), 3, T0), { state: "wait", next: T0 + 60_000 });
  assert.deepEqual(verdictOf(new BgmError(422, "x"), 1, T0), { state: "fail", next: 0 });
  assert.deepEqual(verdictOf(new BgmError(502, "x"), WB_MAX_TRIES, T0), { state: "fail", next: 0 });
  assert.equal(retryAfterOf("90", T0), 90_000);
  assert.equal(retryAfterOf(new Date(T0 + 5_000).toUTCString(), T0), 5_000);
  assert.equal(retryAfterOf("乱写", T0), 0);
});

test("bgm 写回队列: bgm 慢时点击照样立即回包; 写成功标已同步, 写请求用 25 秒超时", async () => {
  const { svc, bgm, drain, timeouts } = await setup();
  bgm.close();
  assert.equal((await actPage(svc, U, "next", { subject: SID, ep: 5 }))?.toast, "已记看完第 5 集");
  assert.equal(row(svc, "p")?.state, "wait");
  assert.equal(row(svc, "p")?.next, T0 + WB_INFLIGHT_MS, "在途那次落不了地时一分钟后由闹钟或 cron 接手");
  assert.deepEqual(bgm.st.writes, []);
  bgm.st.open();
  await drain();
  assert.equal(row(svc, "p")?.state, "ok");
  assert.equal(bgm.st.watched, 5);
  assert.deepEqual(timeouts, [WRITE_TIMEOUT_MS]);
});

test("bgm 写回队列: 超时 (网络) 与 5xx 留待写并按退避排闹钟, 到点 retryDue 重写成功", async () => {
  for (const mode of ["timeout", "502"] as const) {
    const { svc, store, bgm, drain, armed, clock } = await setup(mode);
    await actPage(svc, U, "collect", { subject: SID, type: 4 });
    await drain();
    const r = row(svc, "w");
    assert.equal(r?.state, "wait", mode);
    assert.equal(r?.tries, 1);
    assert.match(r!.error, mode === "timeout" ? /秒没响应/ : /返回 502/);
    assert.deepEqual(armed, [T0 + 15_000]);
    assert.equal(await retryDue(svc), 0, "没到点不重写");
    clock.now = T0 + 15_000;
    assert.equal(await retryDue(svc), 1);
    assert.equal(row(svc, "w")?.tries, 2, "又没写上, 次数加一");
    assert.equal(armed.at(-1), T0 + 15_000 + 30_000);
    bgm.st.mode = "ok";
    clock.now = T0 + 45_000;
    assert.equal(await retryDue(svc), 1);
    assert.equal(row(svc, "w")?.state, "ok");
    assert.deepEqual(store.wants(U), []);
  }
});

test("bgm 写回队列: 429 按 Retry-After 推迟, 不早于 bgm 要求的时间重试", async () => {
  const { svc, bgm, drain, armed, clock } = await setup("429");
  bgm.st.retryAfter = "600";
  await actPage(svc, U, "review", { subject: SID, rate: 8 });
  await drain();
  assert.equal(row(svc, "r")?.state, "wait");
  assert.match(row(svc, "r")!.error, /限流/);
  assert.deepEqual(armed, [T0 + 600_000]);
  clock.now = T0 + 300_000;
  assert.equal(await retryDue(svc), 0);
  bgm.st.mode = "ok";
  clock.now = T0 + 600_000;
  assert.equal(await retryDue(svc), 1);
  assert.equal(row(svc, "r")?.state, "ok");
});

test("bgm 写回队列: 401 标需重新授权, 不再自动打 bgm; 更换令牌后马上续写", async () => {
  const { svc, store, bgm, drain, armed, clock } = await setup("401");
  await actPage(svc, U, "ep.mark", { subject: SID, ep: epId(7), done: true });
  await drain();
  assert.equal(row(svc, "e", epId(7))?.state, "auth");
  assert.deepEqual(armed, [], "授权失效不排重试");
  const v = await home(svc, clock.now);
  assert.match(v, /Bangumi 授权失效了, 更换令牌后自动续写/);
  assert.match(v, /"call":"repat","label":"更换令牌"/);
  clock.now = T0 + 3_600_000;
  const writes = bgm.st.writes.length;
  assert.equal(await retryDue(svc), 0);
  assert.equal(bgm.st.writes.length, writes);
  bgm.st.mode = "ok";
  await actPage(svc, U, "pat", { token: PAT });
  assert.deepEqual(armed, [clock.now]);
  assert.equal(await retryDue(svc), 1);
  assert.equal(row(svc, "e", epId(7))?.state, "ok");
  assert.deepEqual(svc.eps!.pending(U), []);
  assert.deepEqual(store.pending(U), []);
});

test("bgm 写回队列: 别的 4xx 标写回失败带原因, 不自动重试, 单条手动重试写上", async () => {
  const { svc, bgm, drain, armed, clock } = await setup("422");
  await actPage(svc, U, "next", { subject: SID, ep: 6 });
  await drain();
  assert.equal(row(svc, "p")?.state, "fail");
  assert.deepEqual(armed, []);
  const v = await home(svc, clock.now);
  assert.match(v, /"title":"葬送的芙莉莲","subtitle":"看到第 6 话","value":"写回失败: bgm.tv 返回 422","tone":"danger"/);
  assert.match(v, /"call":"sync","label":"重试","args":\{"kind":"p","id":400602\}/);
  bgm.st.mode = "ok";
  assert.equal((await actPage(svc, U, "sync", { kind: "p", id: SID }))?.toast, "已写回 1 项");
  assert.equal(row(svc, "p")?.state, "ok");
  await assert.rejects(actPage(svc, U, "sync", { kind: "p", id: SID }), /已经写上了/);
});

test("bgm 写回队列: 服务重建 (DO 重启) 后待写与状态还在, 到点 cron 兜底写上; 在途那次丢了也会被接手", async () => {
  const { bgm, sql, clock, svc, drain } = await setup("502");
  await actPage(svc, U, "next", { subject: SID, ep: 7 });
  await drain();
  bgm.close();
  await actPage(svc, U, "collect", { subject: SID, type: 1 });
  // 在途的 collect 永远不落地 (实例被回收), 换一个新服务读同一个库
  bgm.st.mode = "ok";
  const again = build(sql, bgm, clock);
  assert.deepEqual(again.svc.wb!.rows(U).map((r) => [r.kind, r.state]), [["p", "wait"], ["w", "wait"]]);
  clock.now = T0 + WB_INFLIGHT_MS;
  const done = retryDue(again.svc);
  bgm.st.open();
  assert.equal(await done, 2);
  assert.deepEqual(again.svc.wb!.rows(U).map((r) => [r.kind, r.state]), [["p", "ok"], ["w", "ok"]]);
  assert.equal(bgm.st.watched, 7);
  assert.deepEqual([again.store.pending(U), again.store.wants(U)], [[], []]);
});

test("bgm 写回队列: 读时本地待写盖住 bgm 旧值, 不闪回; 写上后列表不再出现待写回", async () => {
  const { svc, drain, clock } = await setup("502");
  await actPage(svc, U, "next", { subject: SID, ep: 9 });
  await drain();
  const v = await home(svc, clock.now);
  assert.match(v, /"sub":"看过 9 · 全 12 话"/, "bgm 还是 4 话, 卡上按本地 9 话");
  assert.match(v, /待写回: bgm.tv 返回 502, 马上自动重试/);
});

test("bgm 写回队列: 回包时后台还在写, 不把叠加值存成 bgm 缓存; 写不上时读主页不会误清待写 (原来会静默丢掉)", async () => {
  const { svc, store, bgm, drain, clock } = await setup();
  bgm.close();
  await actPage(svc, U, "next", { subject: SID, ep: 8 });
  bgm.st.mode = "502";
  bgm.st.open();
  await drain();
  await home(svc, clock.now);
  assert.deepEqual(store.pending(U).map((p) => p.ep), [8], "缓存还是 bgm 的 4 话, 待写留着");
  assert.equal(row(svc, "p")?.state, "wait");
});

test("bgm 写回队列: 断开连接时到点的待写停下等重新连接, 不在到期里反复空转; 重新连接后续写", async () => {
  const { svc, store, bgm, drain, armed, clock } = await setup("502");
  await actPage(svc, U, "next", { subject: SID, ep: 6 });
  await drain();
  await actPage(svc, U, "unlink", {});
  bgm.st.mode = "ok";
  clock.now = T0 + 15_000;
  armed.length = 0;
  assert.equal(await retryDue(svc), 1);
  assert.equal(row(svc, "p")?.state, "auth");
  assert.deepEqual(armed, [], "没有到期项就不排闹钟");
  assert.equal(await retryDue(svc), 0, "第二次不再捞到它");
  await actPage(svc, U, "pat", { token: PAT });
  assert.equal(await retryDue(svc), 1);
  assert.equal(row(svc, "p")?.state, "ok");
  assert.deepEqual(store.pending(U), []);
});
