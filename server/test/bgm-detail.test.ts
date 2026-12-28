import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPluginView, checkViewPatch, MAX_VIEW_TEXT, type PluginView, type ViewReply } from "@hx-aioa/protocol";
import { memSql } from "./sql";

const { BgmClient } = await import("../src/bgm/client");
const { BgmService } = await import("../src/bgm/service");
const { BgmStore } = await import("../src/bgm/store");
const { actPage, renderPage } = await import("../src/bgm/view");
const { expectView } = await import("./expect-view");
const { ui } = await import("../src/plugins/sdk/view");

const U = "u-owner";
const PAT = "pat-secret-123";
const NOW = Date.UTC(2026, 11, 23, 4);
const APP = { id: "bgm-app", secret: "bgm-app-secret", redirect: "https://aioa.example/bgm/callback" };
const detail = { id: 7, name: "Sousou no Frieren", name_cn: "葬送的芙莉莲", summary: "勇者一行打倒魔王之后的故事。", eps: 28, date: "2023-09-29", images: { common: "https://lain.bgm.tv/pic/7.jpg" }, rating: { score: 9.1, rank: 1, total: 52000 } };

/** 假 bgm: 详情公开; 我的收藏 404 表示没收藏; POST 收藏按 mode 成功, 500 或 401。 */
function fakeBgm() {
  const state = { mode: "ok" as "ok" | "fail" | "revoked" | "down", mine: null as null | { type: number; ep_status: number }, posts: [] as { subject: string; type: number }[] };
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    if (state.mode === "down") throw new Error("ECONNRESET");
    const ok = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
    if (url.pathname === "/calendar") return ok([]);
    if (url.pathname === "/v0/search/subjects") return ok({ total: 1, data: [detail] });
    if (url.pathname === "/v0/subjects/7") return ok(detail);
    const auth = new Headers(init?.headers).get("Authorization");
    if (state.mode === "revoked" || auth !== `Bearer ${PAT}`) return new Response("{}", { status: 401 });
    if (url.pathname === "/v0/me") return ok({ username: "loli" });
    if (url.pathname === "/v0/users/loli/collections") return ok({ total: 0, data: [] });
    if (url.pathname === "/v0/users/loli/collections/7") return state.mine ? ok({ subject_id: 7, ...state.mine }) : new Response("{}", { status: 404 });
    const m = url.pathname.match(/^\/v0\/users\/-\/collections\/(\d+)$/);
    if (m && init?.method === "POST") {
      if (state.mode === "fail") return new Response("{}", { status: 500 });
      const type = (JSON.parse(String(init.body)) as { type: number }).type;
      state.posts.push({ subject: m[1]!, type });
      state.mine = { type, ep_status: state.mine?.ep_status ?? 0 };
      return new Response(null, { status: 202 });
    }
    return new Response("{}", { status: 404 });
  };
  return { fetch: fetch as typeof globalThis.fetch, state };
}

function setup(app: typeof APP | null = APP) {
  const bgm = fakeBgm();
  const store = new BgmStore(memSql(), { link: "p_bgm_link", state: "p_bgm_state", cache: "p_bgm_cache", pending: "p_bgm_pending", want: "p_bgm_want", review: "p_bgm_review" });
  const svc = new BgmService(store, new BgmClient(bgm.fetch), { secret: "server-secret", app, now: () => NOW });
  return { svc, bgm };
}

const viewOf = (r: ViewReply | void): PluginView => {
  assert.ok(r && r.view);
  expectView(r.view, { slot: "space.panel" });
  return r.view;
};
const json = (v: PluginView) => JSON.stringify(v.nodes);
/** 局部替换的回包 (#2204): 没有整页, 只有带键的块, 拼成一页校验。 */
const patchOf = (r: ViewReply | void) => {
  assert.ok(r && r.patch && !r.view, "回包是局部替换, 不是整页");
  assert.deepEqual(checkViewPatch(r.patch), []);
  expectView(ui.view(r.patch.map((p) => p.node!)), { slot: "space.panel" });
  return JSON.stringify(r.patch);
};
const open = async (svc: InstanceType<typeof BgmService>) => viewOf(await actPage(svc, U, "detail", { subject: 7 }));

test("bgm 详情: 搜索结果的海报点开是详情, 大封面, 中文名与原名, 评分人数, 排名, 集数, 放送日, 简介", async () => {
  const { svc } = setup();
  const r = await actPage(svc, U, "search", { q: "芙莉莲" });
  assert.match(json(viewOf(r)), /"action":\{"call":"detail","label":"看详情","args":\{"subject":7\}\}/);
  const v = await open(svc);
  const s = json(v);
  assert.match(s, /"t":"image","url":"https:\/\/lain.bgm.tv\/pic\/7.jpg"/);
  assert.match(s, /葬送的芙莉莲 · Sousou no Frieren/);
  for (const x of ["★ 9.1 (52000 人)", "#1", "28 集", "2023-09-29", "勇者一行打倒魔王之后的故事。", "返回番剧记录"]) assert.ok(s.includes(x), x);
});

test("bgm 详情: 未连接时我的一块引导连接, 点加入也只提示先连接, 不写 bgm", async () => {
  const { svc, bgm } = setup();
  const v = await open(svc);
  assert.match(json(v), /连接 Bangumi 后可以把这部番加入想看或在看/);
  assert.match(json(v), /"call":"home","label":"去连接"/, "令牌为主 (#1069): 回引导页连接, 不直跳授权");
  assert.doesNotMatch(json(v), /"call":"oauth"/);
  const r = await actPage(svc, U, "collect", { subject: 7, type: 3 });
  assert.equal(r?.toast, "先连接 Bangumi, 再加入在看");
  assert.equal(bgm.state.posts.length, 0);
  assert.match(json(await open(setup(null).svc)), /"call":"home","label":"去连接"/);
});

test("bgm 详情: 加入在看写回 bgm, 我的状态立刻变成在看, 在看列表缓存作废", async () => {
  const { svc, bgm } = setup();
  await actPage(svc, U, "pat", { token: PAT });
  await renderPage(svc, U, NOW);
  const before = await open(svc);
  assert.match(json(before), /"call":"status","label":"＋ 收藏 ▾"/);
  assert.doesNotMatch(json(before), /取消收藏/, "没收藏时不给取消");
  const r = await actPage(svc, U, "collect", { subject: 7, type: 3 });
  assert.equal(r?.toast, "已改成在看");
  assert.deepEqual(bgm.state.posts, [{ subject: "7", type: 3 }]);
  const after = patchOf(r);
  assert.deepEqual(r?.patch?.map((p) => p.key), ["track", "rate"], "改状态只换我的状态与评价两块 (测试里没挂集数格)");
  assert.match(after, /"call":"status","label":"● 在看 ▾"/);
  assert.match(after, /看到第 0 \/ 28 话/);
  assert.equal(svc.store.wants(U).length, 0);
});

test("bgm 详情状态下拉 (#2204): 五种状态加取消收藏, 当前项打勾; 改看过有没看的集时两选一", async () => {
  const { svc, bgm } = setup();
  await actPage(svc, U, "pat", { token: PAT });
  await actPage(svc, U, "collect", { subject: 7, type: 3 });
  const nodes = viewOf(await actPage(svc, U, "detail", { subject: 7 })).nodes;
  const mine = nodes.find((n) => n.t === "section" && n.title === "我的");
  assert.ok(mine && mine.t === "section");
  const acts = mine.nodes.find((n) => n.t === "actions");
  assert.ok(acts && acts.t === "actions");
  const menu = acts.items[0]!.menu!;
  assert.deepEqual(menu.map((a) => a.label), ["想看", "✓ 在看", "看过", "搁置", "抛弃", "取消收藏"]);
  const watched = menu[2]!;
  assert.match(String(watched.confirm), /还有 28 话没标看过/);
  assert.equal(watched.yes, "全部标看过");
  assert.deepEqual(watched.args, { subject: 7, type: 2, all: true });
  assert.deepEqual(watched.alt, { call: "collect", label: "只改状态", args: { subject: 7, type: 2 } });
  const only = await actPage(svc, U, "collect", { subject: 7, type: 2 });
  assert.equal(only?.toast, "已改成看过");
  const un = await actPage(svc, U, "uncollect", { subject: 7 });
  assert.equal(un?.go, "https://bgm.tv/subject/7", "bgm 开放接口没有删除收藏, 打开条目页去删");
  assert.deepEqual(bgm.state.posts.at(-1), { subject: "7", type: 2 });
});

test("bgm 详情: bgm 写不上时状态留在本地, 详情顶部待写回条带重试, 重试成功后清掉", async () => {
  const { svc, bgm } = setup();
  await actPage(svc, U, "pat", { token: PAT });
  bgm.state.mode = "fail";
  const r = await actPage(svc, U, "collect", { subject: 7, type: 1 });
  assert.match(r?.toast ?? "", /先记在本地/);
  const v = patchOf(r);
  assert.match(v, /\\"想看\\" 先记在本地, 还没写回 bgm.tv/);
  assert.match(v, /"call":"collect","label":"重试写回","args":\{"subject":7,"type":1\}/);
  assert.match(v, /"label":"● 想看 ▾"/);
  assert.equal(svc.store.wants(U).length, 1);
  bgm.state.mode = "ok";
  const again = await actPage(svc, U, "collect", { subject: 7, type: 1 });
  assert.equal(again?.toast, "已改成想看");
  assert.equal(svc.store.wants(U).length, 0);
});

test("bgm 详情: 授权失效时提示重连, 待写不丢; 参数不对直接拦下; 详情读不到给错误条与重试", async () => {
  const { svc, bgm } = setup();
  await actPage(svc, U, "pat", { token: PAT });
  bgm.state.mode = "revoked";
  const r = await actPage(svc, U, "collect", { subject: 7, type: 3 });
  assert.match(r?.toast ?? "", /授权失效/);
  assert.equal(svc.store.wants(U).length, 1);
  await assert.rejects(actPage(svc, U, "collect", { subject: 7, type: 9 }), /1 到 5/);
  await assert.rejects(actPage(svc, U, "detail", { subject: "7" }), /缺少条目/);
  const fresh = setup();
  fresh.bgm.state.mode = "down";
  const down = json(await open(fresh.svc));
  assert.match(down, /读不到这部番的资料/);
  assert.match(down, /"call":"detail","label":"重试","args":\{"subject":7\}/);
  assert.equal(await actPage(fresh.svc, U, "home", {}), undefined);
});

test("bgm 详情长简介 (#2271): bgm 回的和缓存里旧的 600 字简介都截到协议上限, 界面合法", async () => {
  const long = "芙".repeat(600);
  const fresh = setup();
  detail.summary = long;
  try {
    const s = json(await open(fresh.svc));
    assert.ok(s.includes(`${"芙".repeat(MAX_VIEW_TEXT - 1)}…`));
  } finally {
    detail.summary = "勇者一行打倒魔王之后的故事。";
  }
  const cached = setup();
  cached.svc.store.putCache("d:7", "", NOW, JSON.stringify({ id: 7, name: "Sousou no Frieren", nameCn: "葬送的芙莉莲", summary: `${long}…` }));
  const v = await open(cached.svc);
  assert.deepEqual(checkPluginView(v), []);
  assert.ok(json(v).includes(`${"芙".repeat(MAX_VIEW_TEXT - 1)}…`));
});

test("简介截断按字符 (#2271): 截点落在 emoji 上不留半个字符, 连省略号不超协议上限", async () => {
  const { clipSummary } = await import("../src/bgm/model");
  const { MAX_VIEW_TEXT } = await import("@hx-aioa/protocol");
  const s = clipSummary(`${"a".repeat(MAX_VIEW_TEXT - 2)}😀😀😀`);
  assert.ok(s.length <= MAX_VIEW_TEXT);
  assert.ok(s.endsWith("…"));
  assert.ok(!/[\uD800-\uDBFF]…$/.test(s));
});

test("bgm 详情追番为先 (#2204): 首屏是标题与小封面, 我的状态, 进度, 评价; 简介, 角色与声优, 关联作品收起在后面", async () => {
  const { svc } = setup();
  await actPage(svc, U, "pat", { token: PAT });
  await actPage(svc, U, "collect", { subject: 7, type: 3 });
  const v = await open(svc);
  assert.deepEqual(checkPluginView(v), []);
  const [top, track, rate] = v.nodes;
  assert.ok(top?.t === "section" && top.title === "葬送的芙莉莲 · Sousou no Frieren");
  assert.ok(top.nodes[0]?.t === "image" && top.nodes[0].height === 140, "封面收小");
  assert.doesNotMatch(JSON.stringify(top), /勇者一行/, "简介不在首屏");
  assert.ok(track?.t === "section" && track.key === "track");
  assert.deepEqual(track.nodes.map((n) => n.key), ["status", "progress"]);
  assert.match(JSON.stringify(track), /看到第 0 \/ 28 话/);
  assert.ok(rate?.t === "section" && rate.key === "rate" && rate.title === "我的评价");
  const folded = v.nodes.filter((n) => n.t === "section" && n.fold).map((n) => (n.t === "section" ? n.title : ""));
  assert.deepEqual(folded.slice(0, 3), ["简介", "角色与声优", "关联作品"]);
  const intro = v.nodes.find((n) => n.t === "section" && n.title === "简介");
  assert.ok(intro?.t === "section" && intro.summary === "勇者一行打倒魔王之后的故事。");
  const keys = JSON.stringify(v.nodes).match(/"key":"[^"]+"/g) ?? [];
  assert.equal(new Set(keys).size, keys.length, "键在整页里唯一");
});

test("bgm 详情: 看完下一话从详情点, 回包只换带键的块, 键都在原来的详情页里", async () => {
  const { svc } = setup();
  await actPage(svc, U, "pat", { token: PAT });
  await actPage(svc, U, "collect", { subject: 7, type: 3 });
  const page = JSON.stringify((await open(svc)).nodes);
  const r = await actPage(svc, U, "next", { subject: 7, ep: 1, from: "detail" });
  const s = patchOf(r);
  for (const p of r!.patch!) assert.ok(page.includes(`"key":"${p.key}"`), p.key);
  assert.match(s, /✓ 看完第 2 话/);
});
