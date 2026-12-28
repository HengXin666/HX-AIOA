import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluginView, ViewReply } from "@hx-aioa/protocol";
import { memSql } from "./sql";

const { BgmClient } = await import("../src/bgm/client");
const { BgmService } = await import("../src/bgm/service");
const { BgmStore } = await import("../src/bgm/store");
const { actPage } = await import("../src/bgm/view");
const { reviewOf } = await import("../src/bgm/review");
const { expectView } = await import("./expect-view");

const U = "u-owner";
const PAT = "pat-secret-123";
const NOW = Date.UTC(2026, 11, 23, 4);
const detail = { id: 7, name: "Sousou no Frieren", name_cn: "葬送的芙莉莲", summary: "勇者一行打倒魔王之后的故事。", eps: 28, images: { common: "https://lain.bgm.tv/pic/7.jpg" }, rating: { score: 9.1 } };
type Mine = { type: number; ep_status: number; rate: number; comment: string; tags: string[] };

/** 假 bgm: 详情公开; 我的收藏按 state.mine; PATCH 评价按 mode 成功, 500, 401, 没收藏 404。 */
function fakeBgm() {
  const state = { mode: "ok" as "ok" | "fail" | "revoked", mine: { type: 3, ep_status: 4, rate: 0, comment: "", tags: [] } as Mine | null, patches: [] as unknown[] };
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const ok = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
    if (url.pathname === "/v0/subjects/7") return ok(detail);
    const auth = new Headers(init?.headers).get("Authorization");
    if (state.mode === "revoked" || auth !== `Bearer ${PAT}`) return new Response("{}", { status: 401 });
    if (url.pathname === "/v0/me") return ok({ username: "loli" });
    if (url.pathname === "/v0/users/loli/collections/7") return state.mine ? ok({ subject_id: 7, ...state.mine }) : new Response("{}", { status: 404 });
    if (url.pathname === "/v0/users/-/collections/7" && init?.method === "PATCH") {
      if (!state.mine) return new Response("{}", { status: 404 });
      if (state.mode === "fail") return new Response("{}", { status: 500 });
      const body = JSON.parse(String(init.body)) as Mine;
      state.patches.push(body);
      state.mine = { ...state.mine, rate: body.rate, comment: body.comment, tags: body.tags };
      return new Response(null, { status: 204 });
    }
    return new Response("{}", { status: 404 });
  };
  return { fetch: fetch as typeof globalThis.fetch, state };
}

async function setup(linked = true) {
  const bgm = fakeBgm();
  const store = new BgmStore(memSql(), { link: "p_bgm_link", state: "p_bgm_state", cache: "p_bgm_cache", pending: "p_bgm_pending", want: "p_bgm_want", review: "p_bgm_review" });
  const svc = new BgmService(store, new BgmClient(bgm.fetch), { secret: "server-secret", app: null, now: () => NOW });
  if (linked) await actPage(svc, U, "pat", { token: PAT });
  return { svc, bgm };
}

const viewOf = (r: ViewReply | void): PluginView => {
  assert.ok(r && r.view);
  expectView(r.view, { slot: "space.panel" });
  return r.view;
};
const json = (v: PluginView) => JSON.stringify(v.nodes);
const save = { subject: 7, rate: "9", comment: " 好看到哭 ", tags: "治愈, 奇幻  治愈 旅行" };

test("bgm 评价: 已收藏的番有我的评价一块, 当前评分与折叠的改评价表单", async () => {
  const { svc } = await setup();
  const v = json(viewOf(await actPage(svc, U, "detail", { subject: 7 })));
  assert.match(v, /"title":"我的评价"/);
  assert.match(v, /"t":"text","text":"未评分","tone":"muted"/, "没打分写未评分, 不显示 0");
  assert.match(v, /还没写短评/);
  assert.match(v, /"t":"form","id":"review"/);
  assert.match(v, /"name":"rate","label":"我的评分","type":"stars","value":0,"max":10/, "十星");
  assert.match(v, /\{"value":"8","label":"力荐"\}/, "每个分值的 bgm 说法");
  assert.match(v, /"name":"private","label":"仅自己可见","type":"switch"/);
  assert.match(v, /"sheet":"★ 打分 \/ 写短评"/, "收成按钮, 点开弹层");
});

test("bgm 评价: 保存后 PATCH 评分, 短评, 去重的标签写回 bgm, 详情当场显示新值", async () => {
  const { svc, bgm } = await setup();
  const r = await actPage(svc, U, "review", save);
  assert.equal(r?.toast, "评价已写回 bgm.tv");
  assert.deepEqual(bgm.state.patches, [{ rate: 9, comment: "好看到哭", tags: ["治愈", "奇幻", "旅行"] }]);
  const v = json(viewOf(r));
  assert.match(v, /"text":"★★★★★★★★★☆ 9 神作","tone":"primary"/);
  assert.match(v, /"t":"chips","items":\["#治愈","#奇幻","#旅行"\]/);
  assert.match(v, /"sheet":"★ 改评分 \/ 短评"/);
  assert.match(v, /"t":"text","text":"好看到哭"/);
  assert.equal(svc.store.review(U, 7), null);
});

test("bgm 评价: bgm 写不上时评价留在本地, 待写回条带重试, 表单与显示都是本地那份, 重试成功清掉", async () => {
  const { svc, bgm } = await setup();
  bgm.state.mode = "fail";
  const r = await actPage(svc, U, "review", save);
  assert.match(r?.toast ?? "", /评价先记在本地/);
  const v = json(viewOf(r));
  assert.match(v, /"title":"评价待写回"/);
  assert.match(v, /"call":"reviewRetry","label":"重试写回","args":\{"subject":7\}/);
  assert.match(v, /9 神作/);
  assert.ok(svc.store.review(U, 7));
  bgm.state.mode = "ok";
  const again = await actPage(svc, U, "reviewRetry", { subject: 7 });
  assert.equal(again?.toast, "评价已写回 bgm.tv");
  assert.equal(svc.store.review(U, 7), null);
  assert.equal(bgm.state.patches.length, 1);
});

test("bgm 评价: 授权失效提示重连且待写不丢; 没收藏的番引导先加入, 写入被拦且不留待写", async () => {
  const { svc, bgm } = await setup();
  bgm.state.mode = "revoked";
  const r = await actPage(svc, U, "review", save);
  assert.match(r?.toast ?? "", /授权失效/);
  assert.ok(svc.store.review(U, 7));

  const fresh = await setup();
  fresh.bgm.state.mine = null;
  assert.match(json(viewOf(await actPage(fresh.svc, U, "detail", { subject: 7 }))), /先加入想看或在看, 再打分/);
  await assert.rejects(actPage(fresh.svc, U, "review", save), /先加入想看或在看再评价/);
  assert.equal(fresh.svc.store.review(U, 7), null);
});

test("bgm 评价: 未连接引导连接且不写 bgm; 评分, 短评, 标签超限直接拦下", async () => {
  const { svc, bgm } = await setup(false);
  const v = json(viewOf(await actPage(svc, U, "detail", { subject: 7 })));
  assert.match(v, /还能打分和写短评/);
  assert.doesNotMatch(v, /我的评价/);
  assert.equal((await actPage(svc, U, "review", save))?.toast, "先连接 Bangumi, 再打分和写短评");
  assert.equal(bgm.state.patches.length, 0);
  assert.throws(() => reviewOf({ rate: "11" }), /0 到 10/);
  assert.throws(() => reviewOf({ rate: "2.5" }), /0 到 10/);
  assert.throws(() => reviewOf({ comment: "字".repeat(201) }), /至多 200 字/);
  assert.throws(() => reviewOf({ tags: Array.from({ length: 11 }, (_, i) => `t${i}`).join(" ") }), /至多 10 个/);
  assert.throws(() => reviewOf({ tags: "长".repeat(21) }), /至多 20 字/);
  assert.deepEqual(reviewOf({}), { rate: 0, comment: "", tags: [] });
});

test("bgm 评价 (#2204): 星级字段传数字也认, 仅自己可见写回 bgm 的 private, 不勾就不带", async () => {
  const { svc, bgm } = await setup();
  await actPage(svc, U, "review", { subject: 7, rate: 8, comment: "", tags: "", private: true });
  assert.deepEqual(bgm.state.patches.at(-1), { rate: 8, comment: "", tags: [], private: true });
  assert.deepEqual(reviewOf({ rate: 8 }), { rate: 8, comment: "", tags: [] });
});
