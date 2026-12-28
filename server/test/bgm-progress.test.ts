import assert from "node:assert/strict";
import { test } from "node:test";
import { memSql } from "./sql";

const { BgmClient } = await import("../src/bgm/client");
const { BgmService } = await import("../src/bgm/service");
const { BgmStore } = await import("../src/bgm/store");
const { actPage, renderPage } = await import("../src/bgm/view");
const { episodesOf } = await import("../src/bgm/model");
const { expectView } = await import("./expect-view");

// 进度写入 (#927): 在看卡看完下一集 +1 写回 bgm; 先记本地待写, 写上才清, 失败可重试, 授权失效不丢
const U = "u-owner";
const PAT = "pat-secret-123";
const NOW = Date.UTC(2026, 11, 21, 4);
const SID = 400602;
const EPS = 12;
const epId = (i: number) => 9000 + i;

/** 假 bgm: 在看一部 (12 集, 看到 4); 章节收藏按 watched 记; mode 切换写失败 (502), 网络不通, 令牌失效。 */
function fakeBgm() {
  const st = { mode: "ok" as "ok" | "fail" | "down" | "revoked", watched: 4, patches: [] as number[][], reads: 0 };
  const ok = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    if (url.pathname === "/calendar") return ok([]);
    // 详情用的公开接口 (条目, 角色, 关联)
    if (url.pathname === `/v0/subjects/${SID}`) return ok({ id: SID, name: "Sousou no Frieren", name_cn: "葬送的芙莉莲", eps: EPS });
    if (url.pathname === `/v0/subjects/${SID}/characters` || url.pathname === `/v0/subjects/${SID}/subjects`) return ok([]);
    if (st.mode === "down") throw new Error("ECONNRESET");
    if (st.mode === "revoked" || new Headers(init?.headers).get("Authorization") !== `Bearer ${PAT}`) return new Response("{}", { status: 401 });
    if (url.pathname === "/v0/me") return ok({ username: "loli" });
    if (url.pathname === `/v0/users/loli/collections/${SID}`) return ok({ subject_id: SID, type: 3, ep_status: st.watched, rate: 0 });
    if (url.pathname === "/v0/users/loli/collections") {
      st.reads++;
      return ok({ total: 1, data: [{ subject: { id: SID, name: "Sousou no Frieren", name_cn: "葬送的芙莉莲", eps: EPS }, type: 3, ep_status: st.watched, rate: 0, updated_at: "2026-12-01" }] });
    }
    if (url.pathname === `/v0/users/-/collections/${SID}/episodes`) {
      if (init?.method === "PATCH") {
        if (st.mode === "fail") return new Response("{}", { status: 502 });
        const body = JSON.parse(String(init.body)) as { episode_id: number[]; type: number };
        assert.equal(body.type, 2);
        st.patches.push(body.episode_id);
        st.watched = Math.max(st.watched, ...body.episode_id.map((id) => id - 9000));
        return new Response(null, { status: 204 });
      }
      assert.equal(url.searchParams.get("episode_type"), "0");
      // 故意乱序, 夹一条 SP (type 1) 与一条坏数据
      const data = [...Array.from({ length: EPS }, (_, k) => EPS - k).map((i) => ({ episode: { id: epId(i), type: 0, sort: i }, type: i <= st.watched ? 2 : 0 })), { episode: { id: 1, type: 1, sort: 1 }, type: 0 }, { type: 2 }];
      return ok({ total: data.length, data });
    }
    return new Response("{}", { status: 404 });
  };
  return { fetch: fetch as typeof globalThis.fetch, st };
}

async function setup() {
  const bgm = fakeBgm();
  const store = new BgmStore(memSql(), { link: "p_bgm_link", state: "p_bgm_state", cache: "p_bgm_cache", pending: "p_bgm_pending", want: "p_bgm_want", review: "p_bgm_review" });
  const svc = new BgmService(store, new BgmClient(bgm.fetch), { secret: "server-secret", app: null, now: () => NOW });
  return { svc, bgm, store };
}

const linked = async () => {
  const s = await setup();
  await actPage(s.svc, U, "pat", { token: PAT });
  return s;
};
/** 详情页 (收尾 #8710: 在看卡点进详情, 看完下一集在 "我的" 段)。 */
const detail = async (svc: InstanceType<typeof BgmService>) => {
  const r = await actPage(svc, U, "detail", { subject: SID });
  assert.ok(r && r.view);
  expectView(r.view, { slot: "space.panel" });
  return JSON.stringify(r.view.nodes);
};
const wall = async (svc: InstanceType<typeof BgmService>) => {
  const v = await renderPage(svc, U, NOW);
  expectView(v, { slot: "space.panel" });
  return JSON.stringify(v.nodes);
};

test("bgm 章节解析: 只留正片按集排好, 坏条目丢掉", () => {
  const eps = episodesOf({ data: [{ episode: { id: 3, type: 0, sort: 2 }, type: 2 }, { episode: { id: 4, type: 1, sort: 1 } }, { episode: { id: 2, type: 0, sort: 1 }, type: 0 }, null, { episode: {} }] });
  assert.deepEqual(eps, [
    { id: 2, sort: 1, done: false },
    { id: 3, sort: 2, done: true },
  ]);
});

test("bgm 进度写入: 在看卡点进详情, 详情里点一下看完第 5 集, 写回 bgm 并就地改收藏缓存, 回包只换详情的进度块且进度变 5", async () => {
  const { svc, bgm, store } = await linked();
  assert.match(await wall(svc), /"call":"detail","label":"看详情","args":\{"subject":400602\}/);
  const before = await detail(svc);
  assert.match(before, /"call":"next","label":"✓ 看完第 5 话","args":\{"subject":400602,"ep":5,"from":"detail"\}/);
  const reads = bgm.st.reads;
  const r = await actPage(svc, U, "next", { subject: SID, ep: 5, from: "detail" });
  assert.equal(r?.toast, "已记看完第 5 集");
  assert.equal(r?.view, undefined, "回包只换详情里带键的块 (#2204)");
  assert.match(JSON.stringify(r?.patch), /✓ 看完第 6 话.*看到第 5 \/ 12 话/);
  const home = await actPage(svc, U, "next", { subject: SID, ep: 6 });
  assert.equal(home?.toast, "已记看完第 6 集");
  assert.deepEqual(home?.patch?.map((p) => p.key), ["grp:3"], "不带 from 是主页上点的, 只换在看分组");
  bgm.st.patches.pop();
  assert.deepEqual(bgm.st.patches, [[epId(5)]]);
  assert.deepEqual(store.pending(U), []);
  const after = await wall(svc);
  assert.equal(bgm.st.reads, reads, "写上后就地改收藏缓存里的进度, 再打开不用重取整份收藏");
  assert.match(after, /"i":6,"n":12,"label":"看到"/);
  assert.doesNotMatch(after, /待写回/);
});

test("bgm 进度写入: 跳着点 (前面几集没标) 一次把前面没看过的都标上", async () => {
  const { svc, bgm } = await linked();
  const r = await svc.progress(U, SID, 7);
  assert.deepEqual(r, { subject: SID, ep: 7, synced: true });
  assert.deepEqual(bgm.st.patches, [[epId(5), epId(6), epId(7)]]);
});

test("bgm 进度写入: bgm 写失败不丢本地动作, 卡上先显示待写回与重试条, 恢复后重试写上", async () => {
  const { svc, bgm, store } = await linked();
  await wall(svc);
  bgm.st.mode = "fail";
  const t = await actPage(svc, U, "next", { subject: SID, ep: 5 });
  assert.match(String(t?.toast), /先记在本地.*bgm.tv 返回 502.*重试写回/);
  assert.equal(store.pending(U)[0]?.ep, 5);
  // 没写上时再点一次: 记最新一集
  await actPage(svc, U, "next", { subject: SID, ep: 6 });
  assert.deepEqual(
    store.pending(U).map((p) => [p.subject, p.ep]),
    [[SID, 6]],
  );
  const v = await wall(svc);
  assert.match(v, /"i":6/);
  assert.match(v, /"text":"待写回","tone":"warning"/);
  assert.match(v, /1 部的进度先记在本地, 还没写回 bgm.tv。bgm.tv 返回 502/);
  assert.match(v, /"call":"sync","label":"重试写回"/);
  assert.match(await detail(svc), /✓ 看完第 7 话.*看到第 6 \/ 12 话 \(待写回\)/);
  bgm.st.mode = "ok";
  assert.deepEqual(await actPage(svc, U, "sync", {}), { toast: "已写回 1 部" });
  assert.deepEqual(bgm.st.patches, [[epId(5), epId(6)]]);
  assert.deepEqual(store.pending(U), []);
  const done = await wall(svc);
  assert.doesNotMatch(done, /待写回|重试写回/);
  assert.match(done, /"i":6/);
});

test("bgm 进度写入: 网络不通同样留着待写, 接口回 synced false 带原因", async () => {
  const { svc, bgm, store } = await linked();
  bgm.st.mode = "down";
  const r = await svc.progress(U, SID, 5);
  assert.equal(r.synced, false);
  assert.match(String(r.error), /连不上 bgm.tv/);
  assert.equal(store.pending(U).length, 1);
  bgm.st.mode = "ok";
  assert.deepEqual(await svc.progress(U, SID), { subject: SID, ep: 5, synced: true }, "不带 ep 就是重试这部的待写");
  await assert.rejects(svc.progress(U, SID), /没有待写回的进度/);
});

test("bgm 进度写入: 授权失效提示重新连接, 待写留着, 断开重连后重试写上; 删号清掉", async () => {
  const { svc, bgm, store } = await linked();
  bgm.st.mode = "revoked";
  assert.deepEqual(await actPage(svc, U, "next", { subject: SID, ep: 5 }), { toast: 'Bangumi 授权失效了, 进度先记在本地; 到 "我的" 更换令牌后, 再点重试写回' });
  await assert.rejects(svc.progress(U, SID), /授权失效/);
  assert.equal(store.pending(U)[0]?.ep, 5);
  await actPage(svc, U, "unlink", {});
  assert.equal(store.pending(U).length, 1, "断开不丢待写");
  bgm.st.mode = "ok";
  await actPage(svc, U, "pat", { token: PAT });
  assert.match(await wall(svc), /待写回/);
  assert.deepEqual(await actPage(svc, U, "sync", {}), { toast: "已写回 1 部" });
  await svc.progress(U, SID, 99).catch((e: Error) => assert.match(e.message, /只有 12 集正片/));
  assert.deepEqual(store.pending(U), [], "超出总集数的直接丢掉, 不留永远写不上的待写");
  store.putPending(U, { subject: SID, ep: 8, at: NOW, error: "" });
  assert.ok(store.purge(U) >= 2);
  assert.deepEqual(store.pending(U), []);
});

test("bgm 进度写入: 未连接没有写入入口, 接口直接拦; 看完最后一集的卡不再给 +1; bgm 已追上的待写自动清", async () => {
  const fresh = await setup();
  assert.doesNotMatch(await wall(fresh.svc), /"call":"next"/);
  assert.doesNotMatch(await detail(fresh.svc), /"call":"next"/);
  await assert.rejects(fresh.svc.progress(U, SID, 5), /还没连接/);
  const { svc, bgm, store } = await linked();
  bgm.st.watched = EPS;
  assert.doesNotMatch(await detail(svc), /"call":"next"/, "看完最后一集不再给一键");
  const s2 = await linked();
  s2.store.putPending(U, { subject: SID, ep: 3, at: NOW, error: "旧的" });
  const v = await wall(s2.svc);
  assert.doesNotMatch(v, /待写回/);
  assert.deepEqual(s2.store.pending(U), []);
  void store;
});

test("bgm 改成看过 (#2204): 选「全部标看过」先把没看的集一次标上再改状态, 选「只改状态」不动集数", async () => {
  const { svc, bgm } = await linked();
  const r = await actPage(svc, U, "collect", { subject: SID, type: 2, all: true });
  assert.match(r?.toast ?? "", /12 话都标看过了$/);
  assert.deepEqual(bgm.st.patches.at(-1), Array.from({ length: 8 }, (_, i) => epId(i + 5)));
  const n = bgm.st.patches.length;
  await actPage(svc, U, "collect", { subject: SID, type: 2 });
  assert.equal(bgm.st.patches.length, n);
});
