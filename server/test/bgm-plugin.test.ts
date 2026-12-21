import assert from "node:assert/strict";
import { test } from "node:test";
import { memSql } from "./sql";

const { BGM_CODE_BAD_STATE, BGM_CODE_BAD_TOKEN, BGM_CODE_OAUTH_OFF, BGM_CODE_UNAVAILABLE, BGM_CODE_UNLINKED } = await import("@hx-aioa/protocol");
const { BgmClient } = await import("../src/bgm/client");
const { BgmService } = await import("../src/bgm/service");
const { BgmStore } = await import("../src/bgm/store");
const { hostMatcher } = await import("../src/plugins/sdk/net");
const manifest = (await import("../../plugins/hengxin666.bgm/plugin.json", { with: { type: "json" } })).default;

const U = "u-owner";
const PAT = "pat-secret-123";
const APP = { id: "bgm-app", secret: "bgm-app-secret", redirect: "https://aioa.example/#/bgm/callback" };
const HOUR = 3_600_000;
const subject = (id: number) => ({ id, name: `n${id}`, name_cn: `中${id}`, images: { common: `http://lain.bgm.tv/pic/${id}.jpg` }, rating: { score: 7.5 } });

/** 假 bgm: 按路径回包, 记下每次请求; down 为 true 时网络不通。 */
function fakeBgm() {
  const calls: { url: string; auth: string | null; ua: string | null; body: string }[] = [];
  const state = { down: false, user: "loli" };
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    calls.push({ url: url.toString(), auth: headers.get("Authorization"), ua: headers.get("User-Agent"), body: String(init?.body ?? "") });
    if (state.down) throw new Error("ECONNRESET");
    const ok = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
    const auth = headers.get("Authorization");
    if (url.pathname === "/calendar") return ok([{ weekday: { id: 1 }, items: [subject(1), { bad: true }] }]);
    if (url.pathname === "/v0/search/subjects") return ok({ total: 1, data: [{ ...subject(2), images: { common: "https://evil.example/x.jpg" } }] });
    if (url.pathname === "/oauth/access_token") return ok({ access_token: "oauth-access", refresh_token: "oauth-refresh", expires_in: 604800 });
    if (auth !== `Bearer ${PAT}` && auth !== "Bearer oauth-access") return new Response("{}", { status: 401 });
    if (url.pathname === "/v0/me") return ok({ username: state.user });
    if (url.pathname === `/v0/users/${state.user}/collections`) return ok({ total: 1, data: [{ subject: subject(3), type: 3, ep_status: 4, rate: 8, updated_at: "2026-12-01" }] });
    return new Response("{}", { status: 404 });
  };
  return { fetch: fetch as typeof globalThis.fetch, calls, state };
}

function setup(app: typeof APP | null = APP) {
  const sql = memSql();
  const bgm = fakeBgm();
  const clock = { now: Date.UTC(2026, 11, 21) };
  const store = new BgmStore(sql, { link: "p_bgm_link", state: "p_bgm_state", cache: "p_bgm_cache", pending: "p_bgm_pending", want: "p_bgm_want", review: "p_bgm_review" });
  const svc = new BgmService(store, new BgmClient(bgm.fetch), { secret: "server-secret", app, now: () => clock.now });
  return { svc, sql, bgm, clock };
}

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return (e as { code?: string }).code ?? String(e);
  }
};

test("bgm: 清单只放行 api.bgm.tv, 封面 lain.bgm.tv 与换令牌的 bgm.tv", () => {
  const allow = hostMatcher(manifest.permissions);
  for (const h of ["api.bgm.tv", "lain.bgm.tv", "bgm.tv"]) assert.ok(allow(h), h);
  for (const h of ["bangumi.tv", "evil.bgm.tv", "example.com"]) assert.ok(!allow(h), h);
});

test("bgm: OAuth state 一次性, 换令牌后令牌加密落库, 状态不回显令牌", async () => {
  const { svc, sql, bgm } = setup();
  const { url } = svc.start(U);
  const u = new URL(url);
  assert.equal(u.origin + u.pathname, "https://bgm.tv/oauth/authorize");
  assert.equal(u.searchParams.get("redirect_uri"), APP.redirect);
  assert.equal(u.searchParams.has("client_secret"), false);
  const state = u.searchParams.get("state")!;
  const st = await svc.callback(U, "code-1", state);
  assert.deepEqual({ linked: st.linked, via: st.via, user: st.user }, { linked: true, via: "oauth", user: "loli" });
  assert.ok(bgm.calls.some((c) => c.url.startsWith("https://bgm.tv/oauth/access_token") && c.body.includes("client_secret=bgm-app-secret")));
  assert.equal(await codeOf(svc.callback(U, "code-1", state)), BGM_CODE_BAD_STATE);
  const rows = JSON.stringify(sql.exec("SELECT * FROM p_bgm_link").toArray());
  assert.ok(!rows.includes("oauth-access") && !rows.includes("oauth-refresh"), "令牌必须是密文");
  assert.ok(!JSON.stringify(svc.status(U)).includes("oauth-access"));
});

test("bgm: 别的账号的 state, 过期 state 被拒; 没配应用时只能用 PAT", async () => {
  const { svc, clock } = setup();
  const s1 = new URL(svc.start("u-other").url).searchParams.get("state")!;
  assert.equal(await codeOf(svc.callback(U, "c", s1)), BGM_CODE_BAD_STATE);
  const s2 = new URL(svc.start(U).url).searchParams.get("state")!;
  clock.now += HOUR;
  assert.equal(await codeOf(svc.callback(U, "c", s2)), BGM_CODE_BAD_STATE);
  const off = setup(null).svc;
  assert.equal(off.status(U).oauth, false);
  assert.throws(() => off.start(U), (e: { code?: string }) => e.code === BGM_CODE_OAUTH_OFF);
});

test("bgm: PAT 先验证再存, 无效令牌给明确错误, 断开后收藏报未连接", async () => {
  const { svc } = setup(null);
  assert.equal(await codeOf(svc.putPat(U, "wrong")), BGM_CODE_BAD_TOKEN);
  assert.equal(svc.status(U).linked, false);
  const st = await svc.putPat(U, PAT);
  assert.equal(st.via, "pat");
  const r = await svc.collections(U, 3, 30, 0);
  assert.deepEqual(r.data.items[0], { subject: { id: 3, name: "n3", nameCn: "中3", cover: "https://lain.bgm.tv/pic/3.jpg", score: 7.5 }, type: 3, ep: 4, rate: 8, updatedAt: "2026-12-01" });
  svc.unlink(U);
  assert.equal(await codeOf(svc.collections(U, 3, 30, 0)), BGM_CODE_UNLINKED);
});

test("bgm: 每日放送读穿缓存, TTL 内不打 bgm, 坏条目丢掉", async () => {
  const { svc, bgm, clock } = setup();
  const a = await svc.calendar();
  assert.deepEqual(a.data, [{ weekday: 1, items: [{ id: 1, name: "n1", nameCn: "中1", cover: "https://lain.bgm.tv/pic/1.jpg", score: 7.5 }] }]);
  clock.now += HOUR;
  const b = await svc.calendar();
  assert.equal(b.at, a.at);
  assert.equal(bgm.calls.length, 1, "缓存新鲜时不该出网");
  clock.now += 7 * HOUR;
  await svc.calendar();
  assert.equal(bgm.calls.length, 2, "过期后重新取");
});

test("bgm: bgm 连不上时回旧数据并标出错, 没有旧数据给 bgm_unavailable", async () => {
  const { svc, bgm, clock } = setup();
  bgm.state.down = true;
  assert.equal(await codeOf(svc.calendar()), BGM_CODE_UNAVAILABLE);
  bgm.state.down = false;
  await svc.calendar();
  bgm.state.down = true;
  clock.now += 7 * HOUR;
  const r = await svc.calendar();
  assert.equal(r.stale, true);
  assert.match(r.error ?? "", /连不上 bgm.tv/);
  assert.equal(r.data[0]?.items.length, 1);
});

test("bgm: 搜索只搜动画, 带 User-Agent, 外域封面被丢掉", async () => {
  const { svc, bgm } = setup();
  const r = await svc.search("葬送", 10, 0);
  assert.deepEqual(r.data, { total: 1, items: [{ id: 2, name: "n2", nameCn: "中2", score: 7.5 }] });
  const call = bgm.calls[0]!;
  assert.deepEqual(JSON.parse(call.body), { keyword: "葬送", filter: { type: [2] } });
  assert.match(call.ua ?? "", /HX-AIOA/);
  await svc.search("葬送", 10, 0);
  assert.equal(bgm.calls.length, 1);
});
