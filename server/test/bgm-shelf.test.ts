import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluginView, ViewNode, ViewReply } from "@hx-aioa/protocol";
import { memSql } from "./sql";

const { BgmClient } = await import("../src/bgm/client");
const { BgmService } = await import("../src/bgm/service");
const { BgmStore } = await import("../src/bgm/store");
const { actPage, renderPage } = await import("../src/bgm/view");
const { tabOf } = await import("./bgm-nodes");
const { expectView } = await import("./expect-view");

const U = "u-owner";
const PAT = "pat-secret-123";
const NOW = Date.UTC(2026, 11, 23, 4);
const APP = { id: "bgm-app", secret: "bgm-app-secret", redirect: "https://aioa.example/bgm/callback" };
const sub = (id: number, score: number, date: string, eps = 12) => ({ id, name: `n${id}`, name_cn: `中${id}`, images: { common: `https://lain.bgm.tv/pic/${id}.jpg` }, rating: { score }, date, eps });
// 看过三部: 我的评分, 站内评分, 放送日, 更新时间各不同序
const DONE = [
  { subject: sub(1, 7.0, "2020-01-01"), type: 2, ep_status: 12, rate: 0, updated_at: "2026-12-10T00:00:00Z" },
  { subject: sub(2, 8.0, "2024-04-01"), type: 2, ep_status: 12, rate: 9, updated_at: "2026-11-01T00:00:00Z" },
  { subject: sub(3, 9.0, "2022-07-01"), type: 2, ep_status: 6, rate: 6, updated_at: "2026-12-20T00:00:00Z" },
];

/** 假 bgm: 收藏按 type 过滤并记下请求的 type 与 limit; mode 切换空收藏, 网络不通, 授权失效。 */
function fakeBgm() {
  const state = { mode: "ok" as "ok" | "empty" | "down" | "revoked", asked: [] as { type: string | null; limit: string | null }[] };
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    if (state.mode === "down") throw new Error("ECONNRESET");
    const ok = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
    if (url.pathname === "/calendar") return ok([]);
    const auth = new Headers(init?.headers).get("Authorization");
    if (url.pathname === "/v0/me") return auth === `Bearer ${PAT}` ? ok({ username: "loli" }) : new Response("{}", { status: 401 });
    if (state.mode === "revoked") return new Response("{}", { status: 401 });
    if (url.pathname === "/v0/users/loli/collections") {
      const type = url.searchParams.get("type");
      state.asked.push({ type, limit: url.searchParams.get("limit") });
      const data = state.mode === "empty" ? [] : type === "2" ? DONE : [];
      return ok({ total: data.length, data });
    }
    return new Response("{}", { status: 404 });
  };
  return { fetch: fetch as typeof globalThis.fetch, state };
}

async function setup(linked = true, app: typeof APP | null = APP) {
  const bgm = fakeBgm();
  const clock = { now: NOW };
  const store = new BgmStore(memSql(), { link: "p_bgm_link", state: "p_bgm_state", cache: "p_bgm_cache", pending: "p_bgm_pending", want: "p_bgm_want", review: "p_bgm_review" });
  const svc = new BgmService(store, new BgmClient(bgm.fetch), { secret: "server-secret", app, now: () => clock.now });
  if (linked) await svc.putPat(U, PAT);
  return { svc, bgm, clock };
}

const viewOf = (r: ViewReply | void): PluginView => {
  assert.ok(r && r.view);
  expectView(r.view, { slot: "space.panel" });
  return r.view;
};
const json = (v: PluginView) => JSON.stringify(v.nodes);
const wallOf = (v: PluginView) => {
  const g = v.nodes.find((n): n is Extract<ViewNode, { t: "group" }> => n.t === "group")!;
  const w = g.nodes[0]!;
  assert.ok(w.t === "posters");
  return { g, w };
};
const shelf = async (svc: InstanceType<typeof BgmService>, args: Record<string, string | number>) => viewOf(await actPage(svc, U, "shelf", args));

test("bgm 收藏: 主页 \"收藏\" 页签默认是想看, 收藏页顶部是自动提交的分类与排序下拉, 五类齐全", async () => {
  const { svc } = await setup();
  const tab = tabOf(await renderPage(svc, U, NOW), "收藏");
  const pick = tab[0]!;
  assert.ok(pick.t === "form" && pick.id === "shelf" && pick.fields[0]!.value === "1");
  assert.ok(tab.some((n) => n.t === "group" && n.title === "想看"));
  const v = await shelf(svc, { type: 3, sort: "updated" });
  const f = v.nodes[0]!;
  assert.ok(f.t === "form" && f.id === "shelf" && f.auto === true);
  assert.deepEqual(f.fields[0]!.options!.map((o) => o.label), ["想看", "看过", "在看", "搁置", "抛弃"]);
  assert.deepEqual(f.fields[1]!.options!.map((o) => o.label), ["评分", "更新时间", "放送日"]);
  assert.match(json(v), /返回番剧记录/);
});

test("bgm 收藏: 按分类取 (一次至多 100 部), 三种排序结果正确, 次行随排序换, 海报点开进详情", async () => {
  const { svc, bgm } = await setup();
  const byUpdated = await shelf(svc, { type: "2", sort: "updated" });
  assert.deepEqual(bgm.state.asked.at(-1), { type: "2", limit: "100" });
  const u = wallOf(byUpdated);
  assert.equal(u.g.title, "看过");
  assert.equal(u.g.count, "3 部");
  assert.deepEqual(u.w.items.map((p) => p.id), ["3", "1", "2"]);
  assert.equal(u.w.items[0]!.sub, "更新 2026-12-20");
  assert.deepEqual(u.w.items[0]!.progress, { i: 6, n: 12, label: "看到" });
  assert.deepEqual(u.w.items[0]!.action, { call: "detail", label: "看详情", args: { subject: 3 } });
  const r = wallOf(await shelf(svc, { type: "2", sort: "rate" })).w;
  assert.deepEqual(r.items.map((p) => p.id), ["2", "3", "1"]);
  assert.deepEqual(r.items.map((p) => p.sub), ["我的 ★ 9", "我的 ★ 6", "★ 7.0"]);
  const d = wallOf(await shelf(svc, { type: "2", sort: "date" })).w;
  assert.deepEqual(d.items.map((p) => p.sub), ["2024-04-01", "2022-07-01", "2020-01-01"]);
  assert.equal(bgm.state.asked.length, 1);
});

test("bgm 收藏: 空分类说清为什么空; 参数不合法回到默认的在看与更新时间", async () => {
  const { svc } = await setup();
  const v = await shelf(svc, { type: "1", sort: "rate" });
  assert.match(json(v), /还没有标成想看的番/);
  const fb = await shelf(svc, { type: "9", sort: "hack" });
  const f = fb.nodes[0]!;
  assert.ok(f.t === "form" && f.fields[0]!.value === "3" && f.fields[1]!.value === "updated");
});

test("bgm 收藏: 未连接写明连接后才能看并给连接按钮, 不打 bgm 收藏", async () => {
  const { svc, bgm } = await setup(false);
  const v = json(await shelf(svc, { type: 2, sort: "rate" }));
  assert.match(v, /连接 Bangumi 后, 这里按想看, 在看, 看过, 搁置, 抛弃分类显示你的番/);
  assert.match(v, /"call":"home","label":"去连接"/, "令牌为主 (#1069), 不直跳授权");
  assert.equal(bgm.state.asked.length, 0);
  assert.match(json(await shelf((await setup(false, null)).svc, {})), /"call":"home","label":"去连接"/);
});

test("bgm 收藏: bgm 报错给错误条与带分类排序的重试; 有旧数据提示后照常显示; 授权失效提示重连", async () => {
  const { svc, bgm, clock } = await setup();
  bgm.state.mode = "down";
  const down = json(await shelf(svc, { type: 2, sort: "rate" }));
  assert.match(down, /读不到看过的收藏/);
  assert.match(down, /"call":"shelf","label":"重试","args":\{"type":2,"sort":"rate"\}/);
  bgm.state.mode = "ok";
  await shelf(svc, { type: 2, sort: "rate" });
  bgm.state.mode = "down";
  clock.now = NOW + 3_600_000;
  const stale = await shelf(svc, { type: 2, sort: "rate" });
  assert.match(json(stale), /先显示上次取到的收藏/);
  assert.equal(wallOf(stale).w.items.length, 3);
  const fresh = await setup();
  fresh.bgm.state.mode = "revoked";
  assert.match(json(await shelf(fresh.svc, { type: 2, sort: "rate" })), /授权失效/);
});

test("bgm 共享片单 (#1192): 成员的收藏页在自己那类后面列所有者的同类收藏, 只读缓存不出网; 所有者没取过的说一句", async () => {
  const { svc, bgm } = await setup();
  const O = "u-friend";
  svc.friends = () => [{ owner: O, name: "衡" }];
  let v = await shelf(svc, { type: 2, sort: "updated" });
  assert.match(json(v), /衡 的看过.*还没打开过这一类收藏/);
  // 所有者自己取过的那份 (用同一份数据当所有者的缓存)
  const mine = svc.store.cached(`c:${U}:2:100:0`)!;
  svc.store.putCache(`c:${O}:2:100:0`, O, NOW, mine.body);
  const asked = bgm.state.asked.length;
  v = await shelf(svc, { type: 2, sort: "updated" });
  const g = v.nodes.find((n) => n.t === "group" && n.title === "衡 的看过");
  assert.ok(g && g.t === "group" && g.count === `${DONE.length} 部`);
  assert.ok(bgm.state.asked.length - asked <= 1, "成员看共享不替所有者出网 (至多是自己那类的一次)");
  assert.ok(!bgm.state.asked.slice(asked).some((a) => a.type !== "2"));
});
