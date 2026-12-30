import assert from "node:assert/strict";
import { test } from "node:test";
import { memSql } from "./sql";

const { BgmClient } = await import("../src/bgm/client");
const { BgmService } = await import("../src/bgm/service");
const { BgmStore } = await import("../src/bgm/store");
const { actPage, codeOf, renderPage, weekdayCn } = await import("../src/bgm/view");
const { expectView } = await import("./expect-view");
const { cardsOf, findNode, railOf, tabOf } = await import("./bgm-nodes");
const { actToday, renderToday } = await import("../src/bgm/remind");
const { TOKEN_PAGE } = await import("../src/bgm/constants");

const U = "u-owner";
const PAT = "pat-secret-123";
const APP = { id: "bgm-app", secret: "bgm-app-secret", redirect: "https://aioa.example/bgm/callback" };
// 2026-12-21 是周一 (东八区), 番 1 周一更新
const NOW = Date.UTC(2026, 11, 21, 4);
// 番 1 带 bgm 热门标签 (#2204), 番 3 的标签是我打的
const subject = (id: number, eps?: number) => ({ id, name: `n${id}`, name_cn: `中${id}`, images: { common: `https://lain.bgm.tv/pic/${id}.jpg` }, rating: { score: id === 2 ? 0 : 8.25 }, date: "2026-10-03", ...(eps ? { eps } : {}), ...(id === 1 ? { tags: [{ name: "治愈", count: 9 }, { name: "奇幻", count: 5 }] } : {}) });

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
      const row = (s: { id: number }, ep: number) => ({ subject: s, type: 3, ep_status: ep, rate: 0, updated_at: "2026-12-01", ...(s.id === 3 ? { tags: ["治愈"] } : {}) });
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

test("bgm 引导页: 未连接是三步 ① 令牌页 ② 粘贴框 ③ 追番, 搜索与放送只在折叠的先逛逛里", async () => {
  const { svc } = setup(null);
  const v = await renderPage(svc, U, NOW);
  expectView(v, { slot: "space.panel" });
  const titles = v.nodes.map((n) => (n.t === "section" ? n.title : n.t));
  assert.deepEqual(titles, ["① 打开 Bangumi 令牌页", "② 粘贴令牌并连接", "③ 开始追番", "先逛逛"]);
  assert.equal(TOKEN_PAGE, "https://next.bgm.tv/demo/access-token");
  const link = findNode(v, "link")!;
  assert.deepEqual(link, { t: "link", label: "打开 Bangumi 令牌页", url: TOKEN_PAGE });
  const step2 = v.nodes[1]!;
  assert.ok(step2.t === "section");
  const form = step2.nodes.find((n) => n.t === "form");
  assert.ok(form && form.t === "form" && form.id === "pat");
  assert.deepEqual(form.fields, [{ name: "token", label: "Access Token", type: "textarea", placeholder: "把复制的令牌粘贴到这里" }], "令牌框从不预填");
  assert.deepEqual(form.actions, [{ call: "pat", label: "连接并验证", tone: "primary" }]);
  assert.ok(!v.nodes.some((n) => n.t === "form" || n.t === "group"), "顶层没有搜索框与放送, 不和引导平铺");
  const explore = v.nodes[3]!;
  assert.ok(explore.t === "section" && explore.fold === true);
  assert.match(JSON.stringify(explore.nodes), /"id":"search".*"每日放送"/);
  assert.doesNotMatch(JSON.stringify(v.nodes), /跳转 bgm.tv 授权|"call":"oauth"/, "没配应用不提 OAuth");
  assert.equal(v.refresh?.everySec, undefined);
  assert.equal(v.refresh?.data, true);
});

test("bgm 引导页: 部署配了应用时 OAuth 只是折叠的次级段, 排在三步之后", async () => {
  const { svc } = setup();
  const v = await renderPage(svc, U, NOW);
  expectView(v, { slot: "space.panel" });
  const i = v.nodes.findIndex((n) => n.t === "section" && n.title === "也可以跳转 bgm.tv 授权");
  assert.equal(i, 3);
  const o = v.nodes[i]!;
  assert.ok(o.t === "section" && o.fold === true);
  assert.match(JSON.stringify(o.nodes), /"call":"oauth","label":"跳转 bgm.tv 授权"\}/, "不是主按钮");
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

test("bgm 我的: 配了应用且是令牌连的给改用跳转授权, 授权成功换成跳转授权后不再给 (#2047)", async () => {
  const { svc } = setup();
  await actPage(svc, U, "pat", { token: PAT });
  const me = JSON.stringify(tabOf(await renderPage(svc, U, NOW), "我的"));
  assert.match(me, /"个人令牌".*"call":"oauth","label":"改用跳转授权".*"call":"repat","label":"更换令牌"/);
  const r = await actPage(svc, U, "oauth", {});
  const st = JSON.stringify(r!.view!.nodes).match(/state=([0-9a-f]+)/)![1]!;
  assert.deepEqual(await actPage(svc, U, "back", { back: `${APP.redirect}?code=c1&state=${st}` }), { toast: "已连接 loli" });
  const after = JSON.stringify(tabOf(await renderPage(svc, U, NOW), "我的"));
  assert.match(after, /"跳转授权"/);
  assert.ok(!after.includes("改用跳转授权"), "已是跳转授权不再给入口");
});

test("bgm 界面: 跳回地址的 code 与 state 在查询串或 hash 里都能取到", () => {
  assert.deepEqual(codeOf("https://a.example/bgm/cb?code=x&state=y"), { code: "x", state: "y" });
  assert.deepEqual(codeOf(" https://a.example/#/bgm/cb?code=x&state=y "), { code: "x", state: "y" });
  assert.equal(codeOf("https://a.example/cb?code=x"), null);
  assert.equal(codeOf("not a url"), null);
});

test("bgm 引导页: 连接并验证成功直达追番主页, 令牌在任何界面都不出现; 空令牌与错令牌就地提示可重试", async () => {
  const { svc } = setup();
  const empty = await actPage(svc, U, "pat", { token: "  " });
  assert.ok(empty && empty.view);
  expectView(empty.view, { slot: "space.panel" });
  assert.match(JSON.stringify(empty.view.nodes), /"t":"banner","tone":"danger".*还没粘贴令牌/);
  const bad = await actPage(svc, U, "pat", { token: "wrong-token-xyz" });
  assert.ok(bad && bad.view);
  expectView(bad.view, { slot: "space.panel" });
  const step2 = bad.view.nodes[1]!;
  assert.ok(step2.t === "section" && step2.nodes[0]!.t === "banner" && step2.nodes[1]!.t === "form", "提示条就在粘贴框上面");
  assert.match(JSON.stringify(step2.nodes[0]), /可重试/);
  assert.ok(!JSON.stringify(bad).includes("wrong-token-xyz"), "错令牌也不回显");
  assert.equal(svc.status(U).linked, false);
  const ok = await actPage(svc, U, "pat", { token: PAT });
  assert.ok(ok && ok.view);
  assert.equal(ok.toast, "已连接 loli");
  expectView(ok.view, { slot: "space.panel" });
  const tabs = ok.view.nodes[0]!;
  assert.ok(tabs.t === "tabs" && tabs.items[0]!.title === "在看", "第 ③ 步: 直接进追番主页 (在看页签)");
  const views = [ok, await renderPage(svc, U, NOW), await renderToday(svc, U, NOW), await actPage(svc, U, "repat", {})];
  for (const x of views) assert.ok(!JSON.stringify(x).includes(PAT), "令牌不回显");
});

test("bgm 主页: 更换令牌给不预填的粘贴框, 换错了旧连接不动; 我的页签有账号, 更换令牌与断开", async () => {
  const { svc } = setup(null);
  await actPage(svc, U, "pat", { token: PAT });
  const me = tabOf(await renderPage(svc, U, NOW), "我的");
  assert.match(JSON.stringify(me), /"账号","value":"loli".*"call":"repat","label":"更换令牌".*"call":"unlink","label":"断开","tone":"danger","confirm"/);
  const r = await actPage(svc, U, "repat", {});
  assert.ok(r && r.view);
  expectView(r.view, { slot: "space.panel" });
  assert.equal(r.view.refresh, undefined, "子页不订阅刷新, 不被冲回主页");
  const f = findNode(r.view, "form", (n) => n.id === "pat")!;
  assert.equal(f.fields[0]!.value, undefined);
  const bad = await actPage(svc, U, "pat", { token: "nope" });
  assert.match(JSON.stringify(bad), /令牌不对或已过期/);
  assert.match(JSON.stringify(bad), /返回番剧记录/);
  assert.ok(svc.status(U).linked, "换错了旧连接还在");
});

test("bgm 界面 (#2204): 在看顶部继续观看, 追番列表一部一行 (看过 n · 全 m 话, 选集, 看完第 n 话乐观), #标签, 有新话与看完了, 今日更新写落后几话", async () => {
  const { svc } = setup();
  await actPage(svc, U, "pat", { token: PAT });
  const v = await renderPage(svc, U, NOW);
  expectView(v, { slot: "space.panel" });
  const tabs = v.nodes[0]!;
  assert.ok(tabs.t === "tabs");
  assert.deepEqual(tabs.items.map((t) => t.title), ["在看", "想看", "看过", "搁置", "抛弃", "放送", "发现", "我的"]);
  const chase = tabOf(v, "在看");
  const upd = chase[0]!;
  assert.ok(upd.t === "group" && upd.title === "今日更新" && upd.count === "1 部更新 · 1 部待看", "首屏先今日更新 / 待看");
  assert.match(JSON.stringify(upd), /"subtitle":"播到第 12 话 · 落后 8 话"/, "今日更新写播到第几话, 落后几话");
  assert.match(JSON.stringify(upd), /"call":"next","label":"看完第 5 集","args":\{"subject":1,"ep":5\}/);
  const group = chase.find((n) => n.t === "group" && n.title === "在看");
  assert.ok(group && group.t === "group");
  assert.equal(group.count, "3 部");
  assert.deepEqual(railOf(group)?.items.map((p) => [p.id, p.sub]), [["1", "看到第 4 话"], ["2", "看到第 5 话"]], "顶部继续观看只列没看完的");
  const filter = group.nodes.find((n) => n.t === "actions");
  assert.ok(filter && filter.t === "actions", "在看列表上方是 #标签 筛选");
  assert.deepEqual(filter.items.map((a) => a.label), ["全部", "#治愈", "#奇幻"]);
  const rows = group.nodes.filter((n) => n.t === "posters" && n.layout === "rows");
  assert.deepEqual(rows.map((n) => n.key), ["card:1", "card:3", "card:2"], "追番列表一部一行, 各带 key");
  const [full, b, c] = cardsOf(group);
  const { menu, quick, ...a } = full!;
  assert.deepEqual(menu?.map((m) => m.label), ["标看过", "搁置", "抛弃", "想看", "取消收藏"], "长按菜单 (在看的卡不列在看)");
  assert.deepEqual(a, {
    id: "1",
    title: "中1",
    tag: { text: "在看", on: true },
    cover: "https://lain.bgm.tv/pic/1.jpg",
    corner: "★ 8.3",
    sub: "看过 4 · 全 12 话",
    tags: ["治愈", "奇幻"],
    progress: { i: 4, n: 12, label: "看到", at: "cover" },
    hint: { text: "有新话", tone: "primary", live: true },
    action: { call: "detail", label: "看详情", args: { subject: 1 } },
    aux: { call: "detail", label: "选集", args: { subject: 1, open: "eps" } },
  });
  const { optimistic, ...q } = quick!;
  assert.deepEqual(q, { call: "next", label: "✓ 看完第 5 话", tone: "primary", args: { subject: 1, ep: 5 } }, "带乐观补丁就不写 pending 文本");
  assert.equal(optimistic?.length, 1);
  assert.equal(optimistic![0]!.key, "card:1", "乐观只换这一行");
  const after = optimistic![0]!.node;
  assert.ok(after.t === "posters" && after.key === "card:1");
  assert.equal(after.items[0]!.sub, "看过 5 · 全 12 话", "先显示看完后的进度");
  assert.equal(after.items[0]!.quick?.label, "✓ 看完第 6 话");
  assert.equal(b!.hint?.text, "看完了", "集数看满还在在看写看完了");
  assert.deepEqual(b!.tags, ["治愈"], "我打的标签优先");
  assert.equal(b!.quick, undefined, "看完了的卡不给 +1");
  assert.equal(c!.quick?.label, "✓ 看完第 6 话", "不知道总集数也给");
  assert.equal(c!.corner, undefined, "没评分不画右上角标");
  assert.equal(c!.hint, undefined, "不在播的不写有新话");
  assert.equal(b!.action?.call, "detail", "在看卡都点进详情 (收尾 #8710), 看完下一集在详情里");
  assert.equal(c!.sub, "看过 5 话");
  assert.equal(c!.progress, undefined, "不知道总集数不画进度条");
  assert.equal(weekdayCn(Date.UTC(2026, 11, 20, 17)), 1);
});

test("bgm 界面 (#2204): 点 #标签 只留带这个标签的在看, 再点回到全部", async () => {
  const { svc } = setup();
  await actPage(svc, U, "pat", { token: PAT });
  const r = await actPage(svc, U, "wall.tag", { tag: "奇幻" });
  const group = tabOf(r!.view!, "在看").find((n) => n.t === "group" && n.title === "在看");
  assert.ok(group && group.t === "group");
  assert.equal(group.count, "#奇幻 1 / 3 部");
  assert.deepEqual(cardsOf(group).map((p) => p.id), ["1"]);
  assert.deepEqual(railOf(group)?.items.map((p) => p.id), ["1", "2"], "继续观看不随标签筛");
  const filter = group.nodes.find((n) => n.t === "actions");
  assert.ok(filter && filter.t === "actions");
  const on = filter.items.find((a) => a.label === "#奇幻")!;
  assert.equal(on.tone, "primary");
  assert.deepEqual(on.args, { tag: "" }, "选中的再点回到全部");
});

test("bgm 界面: 没有在看是说清原因的空态; bgm 连不上有旧数据就提示, 没有就是错误条与重试", async () => {
  const { svc, bgm, clock } = setup();
  bgm.state.mode = "empty";
  await actPage(svc, U, "pat", { token: PAT });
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

test("bgm 界面: 令牌失效提示更换令牌, 断开后回到引导页", async () => {
  const { svc, bgm } = setup();
  await svc.putPat(U, PAT);
  bgm.state.mode = "revoked";
  const v = await renderPage(svc, U, NOW);
  expectView(v, { slot: "space.panel" });
  assert.match(nodesOf(v), /令牌失效或过期.*"call":"repat","label":"更换令牌"/);
  await actPage(svc, U, "unlink", {});
  assert.equal(svc.status(U).linked, false);
  assert.match(nodesOf(await renderPage(svc, U, NOW)), /连接并验证/);
});

/** 假 ctx: core 只有 pushPData 用到的几样, publish 记下内核事件 (每次 pdata_sync 都会发一次)。 */
function fakeCtx() {
  const pushed: { uid: string; plugin: string; coll: string }[] = [];
  const core = { sockets: { clients: () => [] }, users: { ownerId: () => U }, l2a: { publish: (uid: string, _ev: string, p: { plugin: string; coll: string }) => void pushed.push({ uid, plugin: p.plugin, coll: p.coll }) } };
  return { ctx: { core: () => core } as never, pushed };
}

test("bgm 实时: 写类动作成功后推 pdata_sync (WebSocket 唤醒重取), 只读动作不推; 两个界面都不轮询", async () => {
  const { svc } = setup(null);
  const { ctx, pushed } = fakeCtx();
  await actPage(svc, U, "pat", { token: "bad" }, ctx);
  assert.equal(pushed.length, 0, "没连上不推");
  await actPage(svc, U, "pat", { token: PAT }, ctx);
  assert.deepEqual(pushed, [{ uid: U, plugin: "hengxin666.bgm", coll: "bgm" }]);
  await actPage(svc, U, "search", { q: "" }, ctx);
  await actPage(svc, U, "repat", {}, ctx);
  assert.equal(pushed.length, 1, "只读不推");
  await actPage(svc, U, "next", { subject: 1, ep: 5 }, ctx);
  await actPage(svc, U, "sync", {}, ctx);
  await actToday(svc, U, "remind.next", { subject: 1, ep: 6 }, ctx);
  await actPage(svc, U, "unlink", {}, ctx);
  assert.equal(pushed.length, 5);
  for (const v of [await renderPage(svc, U, NOW), await renderToday(svc, U, NOW)]) {
    assert.equal(v.refresh?.everySec, undefined);
    assert.equal(v.refresh?.data, true);
  }
  await actPage(svc, U, "pat", { token: PAT });
  const home = await renderPage(svc, U, NOW);
  assert.equal(home.refresh?.everySec, undefined);
  assert.equal(home.refresh?.data, true);
});

test("估计已播 (#2204): 首播日起每周一话, 有总集数封顶, 没到首播是 0, 没首播日不估", async () => {
  const { airedOf, behindText } = await import("../src/bgm/home");
  const s = { id: 1, name: "", nameCn: "", date: "2026-10-03" };
  assert.equal(airedOf(s, Date.parse("2026-10-03T12:00:00+08:00")), 1);
  assert.equal(airedOf(s, Date.parse("2026-10-10T00:00:00+08:00")), 2);
  assert.equal(airedOf({ ...s, eps: 12 }, NOW), 12);
  assert.equal(airedOf(s, Date.parse("2026-10-02T00:00:00+08:00")), 0);
  assert.equal(airedOf({ id: 1, name: "", nameCn: "" }, NOW), undefined);
  assert.equal(behindText(9, 9), "播到第 9 话 · 已追上");
  assert.equal(behindText(4, undefined, 12), "看到 4/12 话");
});
