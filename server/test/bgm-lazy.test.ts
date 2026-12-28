import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluginView, ViewFetch } from "@hx-aioa/protocol";
import { memSql } from "./sql";

const { BgmClient } = await import("../src/bgm/client");
const { BgmService } = await import("../src/bgm/service");
const { BgmStore } = await import("../src/bgm/store");
const { actPage, drawPage, fetchedPage } = await import("../src/bgm/view");
const { expectView } = await import("./expect-view");
const { findNode, tabOf } = await import("./bgm-nodes");
const { checkPluginView, checkViewFetch } = await import("@hx-aioa/protocol");

// 2026-12-23 周三 (东八区)
const NOW = Date.UTC(2026, 11, 23, 4);
const NET = { net: true };
const OLD = { net: false };
const subject = (id: number) => ({ id, name: `n${id}`, name_cn: `中${id}`, images: { common: `https://lain.bgm.tv/pic/${id}.jpg` }, rating: { score: 7 }, date: "2026-10-03" });
const CAL = [{ weekday: { id: 3 }, items: [subject(30)] }];
const COLL = (priv: boolean) => ({ total: 1, data: [{ subject: subject(5), type: 3, ep_status: 2, rate: 0, updated_at: "2026-12-20T00:00:00Z", private: priv }] });

/** 假 bgm: 记下服务端出网的每个路径与是否带令牌; down 时网络不通。 */
function setup(priv = false) {
  const state = { down: false, calls: [] as { path: string; auth: boolean }[] };
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    state.calls.push({ path: url.pathname, auth: new Headers(init?.headers).has("Authorization") });
    if (state.down) throw new Error("ECONNRESET");
    const ok = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
    if (url.pathname === "/calendar") return ok(CAL);
    if (url.pathname === "/v0/me") return ok({ username: "neko" });
    if (url.pathname === "/v0/users/neko/collections") return ok(COLL(priv));
    return ok({ total: 0, data: [] });
  };
  const clock = { now: NOW };
  const store = new BgmStore(memSql(), { link: "p_bgm_link", state: "p_bgm_state", cache: "p_bgm_cache", pending: "p_bgm_pending", want: "p_bgm_want", review: "p_bgm_review" });
  const svc = new BgmService(store, new BgmClient(fetch as typeof globalThis.fetch), { secret: "server-secret", app: null, now: () => clock.now });
  return { svc, state, clock };
}

const text = (v: PluginView) => JSON.stringify(v.nodes);
const settle = () => new Promise((r) => setTimeout(r, 10));
/** 后台取数落定才往下走: 轮询条件 (至多 2 秒), 不按固定时长猜, 机器慢也不抖。 */
async function until(ok: () => boolean | Promise<boolean>, what: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (await ok()) return;
    await settle();
  }
  assert.fail(`等不到: ${what}`);
}
const loading = (v: PluginView) => tabOf(v, "在看").some((n) => JSON.stringify(n).includes("正在从 bgm.tv 取"));
const fetchOf = (v: PluginView, path: string): ViewFetch | undefined => v.fetch?.find((f) => new URL(f.url).pathname === path);
const fakeClient = (f: ViewFetch, body: unknown) => ({ key: f.key, ok: true, status: 200, body: JSON.stringify(body) });

test("bgm 不等出网: 冷缓存打开立刻回, 放送块加载中, 会直连的客户端拿到 fetch, 交回后出数据, 服务端全程不出网", async () => {
  const { svc, state } = setup();
  const v = await drawPage(svc, "t0", undefined, NET);
  assert.deepEqual(checkPluginView(v), []);
  expectView(v, { slot: "space.panel" });
  assert.equal(state.calls.length, 0);
  assert.match(text(v), /正在从 bgm\.tv 取/);
  const cal = fetchOf(v, "/calendar");
  assert.ok(cal && !JSON.stringify(cal).includes("Authorization"));
  const r = await fetchedPage(svc, "t0", fakeClient(cal, CAL), undefined, NET);
  assert.ok(r.view && !r.view.fetch);
  assert.ok(findNode(r.view, "posters", (n) => n.items.some((p) => p.title === "中30")));
  assert.equal(state.calls.length, 0);
});

test("bgm 直连交回的公开数据只记在这个账号名下, 不写进别人共用的缓存", async () => {
  const { svc } = setup();
  const cal = fetchOf(await drawPage(svc, "t1", undefined, NET), "/calendar")!;
  await fetchedPage(svc, "t1", fakeClient(cal, CAL), undefined, NET);
  const other = await drawPage(svc, "t1b", undefined, NET);
  assert.match(text(other), /正在从 bgm\.tv 取/);
  assert.ok(fetchOf(other, "/calendar"));
});

test("bgm 客户端直连失败由服务端兜底再取; 不会直连的客户端由服务端回包后取完再重取", async () => {
  const { svc, state } = setup();
  const cal = fetchOf(await drawPage(svc, "t2", undefined, NET), "/calendar")!;
  const r = await fetchedPage(svc, "t2", { key: cal.key, ok: false, status: 0 }, undefined, NET);
  assert.ok(r.view && findNode(r.view, "posters", (n) => n.items.some((p) => p.title === "中30")));
  assert.deepEqual(state.calls.map((c) => c.path), ["/calendar"]);
  const b = setup();
  const v = await drawPage(b.svc, "t2", undefined, OLD);
  assert.ok(!v.fetch && /正在从 bgm\.tv 取/.test(text(v)));
  await until(async () => !!findNode(await drawPage(b.svc, "t2", undefined, OLD), "posters", (n) => n.items.some((p) => p.title === "中30")), "服务端取完放送");
});

test("bgm 出网失败: 块上给错误与重试, 退避期内不反复出网; 点重试再取", async () => {
  const { svc, state } = setup();
  state.down = true;
  await drawPage(svc, "t3", undefined, OLD);
  await until(async () => /读不到每日放送/.test(text(await drawPage(svc, "t3", undefined, OLD))), "块上出错误");
  await settle();
  assert.equal(state.calls.length, 1);
  state.down = false;
  await actPage(svc, "t3", "retry", {}, undefined, OLD);
  await drawPage(svc, "t3", undefined, OLD);
  await until(() => state.calls.length >= 2, "点重试再取");
  await settle();
  assert.equal(state.calls.length, 2);
});

test("bgm 收藏: 当天先由服务端带令牌核一次没有私密条目, 之后才交给客户端按用户名直连 (不带令牌)", async () => {
  const { svc, state, clock } = setup();
  await svc.putPat("t4", "tok");
  state.calls.length = 0;
  const first = await drawPage(svc, "t4", undefined, NET);
  assert.ok(!fetchOf(first, "/v0/users/neko/collections"));
  assert.ok(loading(first));
  // 五个状态页签各取一类, 服务端解令牌后并行取; 等到取完入缓存
  await until(async () => !loading(await drawPage(svc, "t4", undefined, NET)), "服务端带令牌取完收藏");
  assert.ok(state.calls.some((c) => c.path === "/v0/users/neko/collections" && c.auth));
  clock.now += 6 * 60_000;
  const later = await drawPage(svc, "t4", undefined, NET);
  const coll = fetchOf(later, "/v0/users/neko/collections");
  assert.ok(coll && !coll.headers?.Authorization);
});

test("bgm 收藏有私密条目: 一直由服务端带令牌取, 不交给客户端", async () => {
  const { svc, clock } = setup(true);
  await svc.putPat("t5", "tok");
  await until(async () => !loading(await drawPage(svc, "t5", undefined, NET)), "服务端带令牌取完收藏");
  clock.now += 6 * 60_000;
  assert.ok(!fetchOf(await drawPage(svc, "t5", undefined, NET), "/v0/users/neko/collections"));
});

test("界面 fetch 校验: 只收 https, 不准带凭据头, key 不重复", () => {
  assert.deepEqual(checkViewFetch([{ key: "a", url: "https://api.bgm.tv/calendar" }]), []);
  assert.ok(checkViewFetch([{ key: "a", url: "http://api.bgm.tv/calendar" }]).length);
  assert.ok(checkViewFetch([{ key: "a", url: "https://x", headers: { Authorization: "Bearer t" } }]).length);
  assert.ok(checkViewFetch([{ key: "a", url: "https://x" }, { key: "a", url: "https://y" }]).length);
});
