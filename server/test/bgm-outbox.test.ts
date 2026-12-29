import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluginView, ViewReply } from "@hx-aioa/protocol";
import { memSql } from "./sql";

const { BgmClient } = await import("../src/bgm/client");
const { BgmService } = await import("../src/bgm/service");
const { BgmStore } = await import("../src/bgm/store");
const { actPage, renderPage } = await import("../src/bgm/view");
const { outboxOf, outboxText } = await import("../src/bgm/outbox");
const { expectView } = await import("./expect-view");

const U = "u-owner";
const PAT = "pat-secret-123";
const NOW = Date.UTC(2026, 11, 23, 4);

/** 假 bgm: 写入 (进度, 收藏, 评价) 按 mode 成功, 500 或 401; 评价对 gone 里的条目回 404 (已取消收藏)。 */
function fakeBgm() {
  const state = { mode: "ok" as "ok" | "fail" | "revoked", gone: new Set<string>(), writes: [] as string[] };
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const ok = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
    if (url.pathname === "/calendar") return ok([]);
    const auth = new Headers(init?.headers).get("Authorization");
    if (url.pathname === "/v0/me") return auth === `Bearer ${PAT}` ? ok({ username: "loli" }) : new Response("{}", { status: 401 });
    if (url.pathname === "/v0/users/loli/collections") return ok({ total: 0, data: [] });
    if (url.pathname.startsWith("/v0/episodes")) return ok({ total: 2, data: [{ id: 701, sort: 1, ep: 1, type: 0 }, { id: 702, sort: 2, ep: 2, type: 0 }] });
    if (init?.method && init.method !== "GET") {
      if (state.mode === "revoked") return new Response("{}", { status: 401 });
      if (state.mode === "fail") return new Response("{}", { status: 500 });
      const m = url.pathname.match(/\/collections\/(\d+)/);
      if (init.method === "PATCH" && m && state.gone.has(m[1]!) && !url.pathname.endsWith("/episodes")) return new Response("{}", { status: 404 });
      state.writes.push(`${init.method} ${url.pathname}`);
      return new Response(null, { status: 204 });
    }
    return new Response("{}", { status: 404 });
  };
  return { fetch: fetch as typeof globalThis.fetch, state };
}

async function setup() {
  const bgm = fakeBgm();
  const store = new BgmStore(memSql(), { link: "p_bgm_link", state: "p_bgm_state", cache: "p_bgm_cache", pending: "p_bgm_pending", want: "p_bgm_want", review: "p_bgm_review" });
  const svc = new BgmService(store, new BgmClient(bgm.fetch), { secret: "server-secret", app: null, now: () => NOW });
  await actPage(svc, U, "pat", { token: PAT });
  return { svc, bgm, store };
}

const json = (v: PluginView) => JSON.stringify(v.nodes);
const home = async (svc: InstanceType<typeof BgmService>) => {
  const v = await renderPage(svc, U, NOW);
  expectView(v, { slot: "space.panel" });
  return v;
};
const sync = async (svc: InstanceType<typeof BgmService>): Promise<ViewReply | void> => actPage(svc, U, "sync", {});

test("bgm 待写回: 只有进度时文案沿用原说法; 三种混合时按分类写总数", () => {
  assert.equal(outboxText({ progress: 2, want: 0, review: 0, ep: 0, error: "bgm.tv 返回 500" }), "2 部的进度先记在本地, 还没写回 bgm.tv。bgm.tv 返回 500");
  assert.equal(outboxText({ progress: 1, want: 2, review: 1, ep: 0 }), "4 项改动先记在本地 (进度 1 部, 收藏状态 2 部, 评价 1 部), 还没写回 bgm.tv。");
  assert.equal(outboxText({ progress: 0, want: 0, review: 1, ep: 0 }), "1 项改动先记在本地 (评价 1 部), 还没写回 bgm.tv。");
});

test("bgm 待写回: 收藏状态与评价写不上时主页也有待写回条, 一次重试全部写回并清空", async () => {
  const { svc, bgm, store } = await setup();
  bgm.state.mode = "fail";
  await actPage(svc, U, "collect", { subject: 7, type: 3 });
  await actPage(svc, U, "review", { subject: 8, rate: "8", comment: "好看", tags: "" });
  assert.deepEqual(outboxOf(svc, U), { progress: 0, want: 1, review: 1, ep: 0, error: "bgm.tv 返回 500" });
  const v = json(await home(svc));
  assert.match(v, /2 项改动先记在本地 \(收藏状态 1 部, 评价 1 部\), 还没写回 bgm.tv/);
  assert.match(v, /"call":"sync","label":"重试写回"/);
  bgm.state.mode = "ok";
  assert.equal((await sync(svc))?.toast, "已写回 2 项");
  assert.deepEqual([store.wants(U).length, store.reviews(U).length], [0, 0]);
  assert.deepEqual(bgm.state.writes, ["POST /v0/users/-/collections/7", "PATCH /v0/users/-/collections/8"]);
  assert.doesNotMatch(json(await home(svc)), /待写回/);
});

test("bgm 待写回: 仍写不上时报还剩几部与原因, 待写都留着; 评价的番已取消收藏时清掉那条不算失败", async () => {
  const { svc, bgm, store } = await setup();
  bgm.state.mode = "fail";
  await actPage(svc, U, "collect", { subject: 7, type: 1 });
  await actPage(svc, U, "review", { subject: 8, rate: "6", comment: "", tags: "" });
  const r = await sync(svc);
  assert.equal(r?.toast, "还有 2 项没写上: bgm.tv 返回 500");
  assert.deepEqual([store.wants(U).length, store.reviews(U).length], [1, 1]);
  bgm.state.mode = "ok";
  bgm.state.gone.add("8");
  assert.equal((await sync(svc))?.toast, "已写回 1 项");
  assert.equal(store.reviews(U).length, 0);
});

test("bgm 待写回: 授权失效提示重新连接, 三种待写都不丢", async () => {
  const { svc, bgm, store } = await setup();
  bgm.state.mode = "fail";
  await actPage(svc, U, "collect", { subject: 7, type: 3 });
  await actPage(svc, U, "review", { subject: 8, rate: "9", comment: "", tags: "神作" });
  bgm.state.mode = "revoked";
  assert.match((await sync(svc))?.toast ?? "", /授权失效/);
  assert.deepEqual([store.wants(U).length, store.reviews(U).length], [1, 1]);
});
