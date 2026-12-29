import assert from "node:assert/strict";
import { test } from "node:test";
import { memSql } from "./sql";

const { BgmClient } = await import("../src/bgm/client");
const { BgmService } = await import("../src/bgm/service");
const { BgmStore } = await import("../src/bgm/store");
const { BgmEpisodes } = await import("../src/bgm/episodes");
const { actPage } = await import("../src/bgm/view");

// 点击不等 bgm (主人: "等一下卡那么多, 你不会在后台异步吗?"): 写回先记本地立即回包, bgm 写在后台, 落定推一次重取
const U = "u-owner";
const PAT = "pat-secret-123";
const SID = 400602;
const EPS = 12;
const NOW = Date.UTC(2026, 11, 21, 4);
const epId = (i: number) => 9000 + i;

/** 假 bgm: 写请求 (PATCH / PUT / POST) 卡在闸门, open 后才回; fail 时写回 502。 */
function fakeBgm() {
  const st = { watched: 4, fail: false, writes: [] as string[], reads: 0, gate: Promise.resolve(), open: () => {} };
  const ok = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    if (method !== "GET") {
      await st.gate;
      st.writes.push(`${method} ${url.pathname}`);
      if (st.fail) return new Response("{}", { status: 502 });
      if (method === "PATCH" && url.pathname.endsWith("/episodes")) st.watched = Math.max(st.watched, ...(JSON.parse(String(init?.body)) as { episode_id: number[] }).episode_id.map((id) => id - 9000));
      return new Response(null, { status: 204 });
    }
    st.reads++;
    if (url.pathname === `/v0/subjects/${SID}`) return ok({ id: SID, name: "Frieren", name_cn: "芙莉莲", eps: EPS });
    if (url.pathname.startsWith(`/v0/subjects/${SID}/`)) return ok([]);
    if (url.pathname === "/v0/me") return ok({ username: "loli" });
    if (url.pathname === `/v0/users/loli/collections/${SID}`) return ok({ subject_id: SID, type: 3, ep_status: st.watched, rate: 0 });
    if (url.pathname === "/v0/users/loli/collections") return ok({ total: 1, data: [{ subject: { id: SID, name: "Frieren", eps: EPS }, type: 3, ep_status: st.watched, rate: 0, updated_at: "2026-12-01" }] });
    if (url.pathname === `/v0/users/-/collections/${SID}/episodes`) return ok({ total: EPS, data: Array.from({ length: EPS }, (_, k) => ({ episode: { id: epId(k + 1), type: 0, sort: k + 1 }, type: k + 1 <= st.watched ? 2 : 0 })) });
    return new Response("{}", { status: 404 });
  };
  const close = () => {
    st.gate = new Promise((r) => (st.open = r));
  };
  return { fetch: fetch as typeof globalThis.fetch, st, close };
}

async function setup() {
  const bgm = fakeBgm();
  const sql = memSql();
  const store = new BgmStore(sql, { link: "l", state: "s", cache: "c", pending: "p", want: "w", review: "r" });
  const svc = new BgmService(store, new BgmClient(bgm.fetch), { secret: "k", app: null, now: () => NOW });
  svc.eps = new BgmEpisodes(sql, "e", svc, () => NOW);
  await actPage(svc, U, "pat", { token: PAT });
  const jobs: Promise<unknown>[] = [];
  const pushed: string[] = [];
  svc.later = (job) => void jobs.push(job);
  svc.settled = (u) => void pushed.push(u);
  const drain = async () => {
    while (jobs.length) await jobs.shift();
  };
  return { svc, store, bgm, drain, pushed };
}

test("bgm 后台写回: 写请求卡住时点击照样回包, 回包按本地待写画; 写上后清待写, 推一次, 再画不出网", async () => {
  const { svc, store, bgm, drain, pushed } = await setup();
  await actPage(svc, U, "detail", { subject: SID });
  bgm.close();
  const r = await actPage(svc, U, "next", { subject: SID, ep: 5, from: "detail" });
  assert.equal(r?.toast, "已记看完第 5 集");
  assert.match(JSON.stringify(r), /看到第 5 \/ 12 话 \(待写回\)/);
  assert.deepEqual(bgm.st.writes, [], "回包时 bgm 还没写");
  assert.equal((await actPage(svc, U, "ep.mark", { subject: SID, ep: epId(7), done: true }))?.toast, "已标成看过");
  assert.equal((await actPage(svc, U, "collect", { subject: SID, type: 4 }))?.toast, "已改成搁置");
  assert.equal((await actPage(svc, U, "review", { subject: SID, rate: 8 }))?.toast, "已记下评价, 正在写回 bgm.tv", "回包时还没写上, 不说已写回");
  bgm.st.open();
  await drain();
  assert.deepEqual(bgm.st.writes, [`PATCH /v0/users/-/collections/${SID}/episodes`, `PUT /v0/users/-/collections/-/episodes/${epId(7)}`, `POST /v0/users/-/collections/${SID}`, `PATCH /v0/users/-/collections/${SID}`], "同一部按点的顺序写");
  assert.deepEqual([store.pending(U), store.wants(U), svc.eps!.pending(U)], [[], [], []]);
  assert.deepEqual(pushed, [U, U, U, U]);
  const reads = bgm.st.reads;
  const after = JSON.stringify((await actPage(svc, U, "detail", { subject: SID }))?.view?.nodes);
  assert.equal(bgm.st.reads, reads, "写上后就地改缓存, 再打开详情不等 bgm");
  assert.match(after, /看到第 6 \/ 12 话/);
  assert.match(after, /● 搁置 ▾/);
  assert.doesNotMatch(after, /待写回/);
});

test("bgm 后台写回: 第一次在路上时连点, 后面几次合成一次写最新的; 写不上留待写, 推一次让界面显示重试写回", async () => {
  const { svc, store, bgm, drain, pushed } = await setup();
  bgm.close();
  for (const ep of [5, 6, 7]) await actPage(svc, U, "next", { subject: SID, ep });
  bgm.st.open();
  await drain();
  assert.equal(bgm.st.writes.length, 2, "第 5 集那次已在路上, 第 6, 7 集合成一次");
  assert.equal(bgm.st.watched, 7);
  assert.deepEqual(store.pending(U), []);
  bgm.st.fail = true;
  bgm.st.writes.length = 0;
  pushed.length = 0;
  assert.equal((await actPage(svc, U, "next", { subject: SID, ep: 8 }))?.toast, "已记看完第 8 集");
  await drain();
  assert.equal(bgm.st.writes.length, 1, "后台只写一次, 没写上的交给写回队列按退避重试 (bgm-wbqueue.test.ts)");
  assert.deepEqual(store.pending(U).map((p) => [p.ep, p.error]), [[8, "bgm.tv 返回 502"]]);
  assert.deepEqual(pushed, [U]);
});
