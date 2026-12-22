import assert from "node:assert/strict";
import { test } from "node:test";
import { memSql } from "./sql";

const { BgmClient } = await import("../src/bgm/client");
const { BgmService } = await import("../src/bgm/service");
const { BgmStore } = await import("../src/bgm/store");
const { actPage, codeOf, renderPage, weekdayCn } = await import("../src/bgm/view");
const { expectView } = await import("./expect-view");

const U = "u-owner";
const PAT = "pat-secret-123";
const APP = { id: "bgm-app", secret: "bgm-app-secret", redirect: "https://aioa.example/bgm/callback" };
// 2026-12-21 是周一 (东八区), 番 1 周一更新
const NOW = Date.UTC(2026, 11, 21, 4);
const subject = (id: number, eps?: number) => ({ id, name: `n${id}`, name_cn: `中${id}`, images: { common: `https://lain.bgm.tv/pic/${id}.jpg` }, rating: { score: id === 2 ? 0 : 8.25 }, date: "2026-10-03", ...(eps ? { eps } : {}) });

/** 假 bgm: 在看 3 部 (今日更新, 看完了, 没评分), mode 切换空列表, 网络不通, 令牌失效。 */
function fakeBgm() {
  const state = { mode: "ok" as "ok" | "empty" | "down" | "revoked" };
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    if (state.mode === "down") throw new Error("ECONNRESET");
    const ok = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
    if (url.pathname === "/calendar") return ok([{ weekday: { id: 1 }, items: [subject(1)] }]);
    if (url.pathname === "/oauth/access_token") return ok({ access_token: "oauth-access", refresh_token: "oauth-refresh", expires_in: 604800 });
    const auth = new Headers(init?.headers).get("Authorization");
    if (state.mode === "revoked" || (auth !== `Bearer ${PAT}` && auth !== "Bearer oauth-access")) return new Response("{}", { status: 401 });
    if (url.pathname === "/v0/me") return ok({ username: "loli" });
    if (url.pathname === "/v0/users/loli/collections") {
      if (state.mode === "empty") return ok({ total: 0, data: [] });
      const row = (s: object, ep: number) => ({ subject: s, type: 3, ep_status: ep, rate: 0, updated_at: "2026-12-01" });
      return ok({ total: 3, data: [row(subject(1, 12), 4), row(subject(3, 12), 12), row(subject(2), 5)] });
    }
    return new Response("{}", { status: 404 });
  };
  return { fetch: fetch as typeof globalThis.fetch, state };
}

function setup(app: typeof APP | null = APP) {
  const bgm = fakeBgm();
  const clock = { now: NOW };
  const store = new BgmStore(memSql(), { link: "p_bgm_link", state: "p_bgm_state", cache: "p_bgm_cache", pending: "p_bgm_pending", want: "p_bgm_want", review: "p_bgm_review" });
  const svc = new BgmService(store, new BgmClient(bgm.fetch), { secret: "server-secret", app, now: () => clock.now });
  return { svc, bgm, clock };
}

const nodesOf = (v: { nodes: unknown[] }) => JSON.stringify(v.nodes);

test("bgm 界面: 未连接给跳转授权与折叠的令牌兜底; 部署没配应用时只给令牌", async () => {
  const { svc } = setup();
  const v = await renderPage(svc, U, NOW);
  expectView(v, { slot: "space.panel" });
  assert.match(nodesOf(v), /跳转 bgm.tv 授权/);
  assert.match(nodesOf(v), /"fold":true/);
  const off = await renderPage(setup(null).svc, U, NOW);
  expectView(off, { slot: "space.panel" });
  assert.doesNotMatch(nodesOf(off), /跳转 bgm.tv 授权/);
  assert.match(nodesOf(off), /用令牌连接/);
});

test("bgm 界面: 跳转授权回授权链接, 粘贴跳回地址后连上, state 只认本账号", async () => {
  const { svc } = setup();
  const r = await actPage(svc, U, "oauth", {});
  assert.ok(r && r.view);
  expectView(r.view, { slot: "space.panel" });
  const url = new URL(JSON.stringify(r.view.nodes).match(/https:\/\/bgm\.tv\/oauth\/authorize[^"]+/)![0]);
  const state = url.searchParams.get("state")!;
  assert.equal(url.searchParams.get("redirect_uri"), APP.redirect);
  await assert.rejects(actPage(svc, "u-other", "back", { back: `${APP.redirect}?code=c1&state=${state}` }));
  const r3 = await actPage(svc, U, "oauth", {});
  const st3 = JSON.stringify(r3!.view!.nodes).match(/state=([0-9a-f]+)/)![1]!;
  assert.deepEqual(await actPage(svc, U, "back", { back: `${APP.redirect}?code=c1&state=${st3}` }), { toast: "已连接 loli" });
  assert.equal(svc.status(U).via, "oauth");
  await assert.rejects(actPage(svc, U, "back", { back: "随便写的" }), /code 与 state/);
});

test("bgm 界面: 跳回地址的 code 与 state 在查询串或 hash 里都能取到", () => {
  assert.deepEqual(codeOf("https://a.example/bgm/cb?code=x&state=y"), { code: "x", state: "y" });
  assert.deepEqual(codeOf(" https://a.example/#/bgm/cb?code=x&state=y "), { code: "x", state: "y" });
  assert.equal(codeOf("https://a.example/cb?code=x"), null);
  assert.equal(codeOf("not a url"), null);
});

test("bgm 界面: 用令牌连接后界面任何地方都不出现令牌; 空令牌直接拦下", async () => {
  const { svc } = setup();
  await assert.rejects(actPage(svc, U, "pat", { token: "  " }), /个人令牌/);
  assert.deepEqual(await actPage(svc, U, "pat", { token: PAT }), { toast: "已连接 loli" });
  const v = await renderPage(svc, U, NOW);
  expectView(v, { slot: "space.panel" });
  assert.ok(!JSON.stringify(v).includes(PAT));
});

test("bgm 界面: 在看海报墙, 封面, 评分或放送日, 看到 x/y, 今日更新与看完了角标", async () => {
  const { svc } = setup();
  await actPage(svc, U, "pat", { token: PAT });
  const v = await renderPage(svc, U, NOW);
  expectView(v, { slot: "space.panel" });
  const group = v.nodes.find((n) => n.t === "group");
  assert.ok(group && group.t === "group");
  assert.equal(group.title, "在看");
  assert.equal(group.count, "3 部");
  const wall = group.nodes[0]!;
  assert.ok(wall.t === "posters");
  const [a, b, c] = wall.items;
  assert.deepEqual(a, { id: "1", title: "中1", cover: "https://lain.bgm.tv/pic/1.jpg", sub: "★ 8.3", progress: { i: 4, n: 12, label: "看到" }, badge: { text: "今日更新", tone: "primary" }, action: { call: "detail", label: "看详情", args: { subject: 1 } } });
  assert.equal(b!.badge?.text, "看完了");
  assert.equal(b!.action?.call, "detail", "在看卡都点进详情 (收尾 #8710), 看完下一集在详情里");
  assert.equal(c!.sub, "2026-10-03");
  assert.deepEqual(c!.progress, { i: 5, label: "看到" });
  assert.equal(weekdayCn(Date.UTC(2026, 11, 20, 17)), 1);
});

test("bgm 界面: 没有在看是说清原因的空态; bgm 连不上有旧数据就提示, 没有就是错误条与重试", async () => {
  const { svc, bgm, clock } = setup();
  await actPage(svc, U, "pat", { token: PAT });
  bgm.state.mode = "empty";
  const empty = await renderPage(svc, U, NOW);
  expectView(empty, { slot: "space.panel" });
  assert.match(nodesOf(empty), /还没有在看的番/);

  const fresh = setup();
  await actPage(fresh.svc, U, "pat", { token: PAT });
  await renderPage(fresh.svc, U, NOW);
  fresh.bgm.state.mode = "down";
  fresh.clock.now = NOW + 3_600_000;
  const stale = await renderPage(fresh.svc, U, fresh.clock.now);
  expectView(stale, { slot: "space.panel" });
  assert.match(nodesOf(stale), /"t":"banner","tone":"warning"/);
  assert.match(nodesOf(stale), /"t":"posters"/);

  bgm.state.mode = "down";
  clock.now = NOW + 3_600_000;
  const down = await renderPage(svc, U, clock.now);
  expectView(down, { slot: "space.panel" });
  assert.match(nodesOf(down), /"tone":"danger"/);
  assert.match(nodesOf(down), /"call":"retry"/);
});

test("bgm 界面: 授权失效提示断开重连, 断开后回到未连接", async () => {
  const { svc, bgm } = setup();
  await actPage(svc, U, "pat", { token: PAT });
  bgm.state.mode = "revoked";
  const v = await renderPage(svc, U, NOW);
  expectView(v, { slot: "space.panel" });
  assert.match(nodesOf(v), /授权失效/);
  await actPage(svc, U, "unlink", {});
  assert.equal(svc.status(U).linked, false);
  assert.match(nodesOf(await renderPage(svc, U, NOW)), /连接 Bangumi/);
});
