import assert from "node:assert/strict";
import { test } from "node:test";
import { memSql } from "./sql";

const { BgmClient } = await import("../src/bgm/client");
const { BgmService } = await import("../src/bgm/service");
const { BgmStore } = await import("../src/bgm/store");
const { BgmRemind, renderToday, actToday, REMIND_VIEW } = await import("../src/bgm/remind");
const { actPage } = await import("../src/bgm/view");
const { expectView } = await import("./expect-view");

// 新集放送提醒第一片 (#956): 在看 ∩ 今日放送; 有更新 / 无更新 / 未连接 / 接口报错 / 授权失效 / 开关 / 看完下一集
const U = "u-owner";
const PAT = "pat-secret-123";
// 2026-12-22 (东八区星期二) 04:00
const NOW = Date.UTC(2026, 11, 21, 20);
const TUE = 2;
const subj = (id: number, eps: number) => ({ id, name: `Anime ${id}`, name_cn: `番 ${id}`, eps, images: { common: `https://lain.bgm.tv/pic/${id}.jpg` } });

/** 假 bgm: 放送表 (公开) 星期二有 1 2 3 5 6 7; 在看 1 (看到 9/28) 2 (看完 12/12) 3 4 (星期二没有) 5 6 7; mode 切网络不通 / 令牌失效。 */
function fakeBgm() {
  const st = { mode: "ok" as "ok" | "down" | "revoked" | "none", calls: 0, ep: new Map([[1, 9], [2, 12], [3, 0], [4, 1], [5, 1], [6, 2], [7, 3]]), patches: 0 };
  const ok = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    st.calls++;
    if (st.mode === "down") throw new Error("ECONNRESET");
    if (url.pathname === "/calendar") return ok([{ weekday: { id: 1 }, items: [subj(4, 12)] }, { weekday: { id: TUE }, items: st.mode === "none" ? [] : [1, 2, 3, 5, 6, 7].map((i) => subj(i, i === 1 ? 28 : 12)) }]);
    if (st.mode === "revoked" || new Headers(init?.headers).get("Authorization") !== `Bearer ${PAT}`) return new Response("{}", { status: 401 });
    if (url.pathname === "/v0/me") return ok({ username: "loli" });
    if (url.pathname === "/v0/users/loli/collections") {
      const data = [...st.ep].map(([i, ep]) => ({ subject: subj(i, i === 1 ? 28 : 12), type: 3, ep_status: ep, rate: 0, updated_at: "2026-12-01" }));
      return ok({ total: data.length, data });
    }
    const m = url.pathname.match(/^\/v0\/users\/-\/collections\/(\d+)\/episodes$/);
    if (m) {
      const id = Number(m[1]);
      if (init?.method === "PATCH") {
        st.patches++;
        st.ep.set(id, (JSON.parse(String(init.body)) as { episode_id: number[] }).episode_id.length + (st.ep.get(id) ?? 0));
        return new Response(null, { status: 204 });
      }
      return ok({ data: Array.from({ length: id === 1 ? 28 : 12 }, (_, k) => ({ episode: { id: id * 1000 + k + 1, type: 0, sort: k + 1 }, type: k < (st.ep.get(id) ?? 0) ? 2 : 0 })) });
    }
    return new Response("{}", { status: 404 });
  };
  return { fetch: fetch as typeof globalThis.fetch, st };
}

async function setup(linked = true) {
  const bgm = fakeBgm();
  const sql = memSql();
  const store = new BgmStore(sql, { link: "p_bgm_link", state: "p_bgm_state", cache: "p_bgm_cache", pending: "p_bgm_pending", want: "p_bgm_want", review: "p_bgm_review" });
  const svc = new BgmService(store, new BgmClient(bgm.fetch), { secret: "server-secret", app: null, now: () => NOW });
  svc.remind = new BgmRemind(sql, "p_bgm_remind");
  if (linked) await svc.putPat(U, PAT);
  return { svc, bgm };
}

const card = async (svc: InstanceType<typeof BgmService>) => {
  const v = await renderToday(svc, U, NOW);
  expectView(v, { slot: "overview.card" });
  expectView(v, { slot: "space.panel" });
  return v;
};
const json = (v: unknown) => JSON.stringify(v);

test("今日更新: 在看里今天放送的, 待看给看完下一集, 看完的变淡, 最多 4 部加开关行, 实时重取不轮询", async () => {
  const { svc } = await setup();
  const v = await card(svc);
  assert.equal(v.refresh?.everySec, undefined, "不定时轮询 (#1069)");
  assert.equal(v.refresh?.data, true, "写进度后经 pdata_sync 实时重取");
  assert.equal(REMIND_VIEW, "hengxin666.bgm.today");
  const [stats, list] = v.nodes;
  assert.ok(stats?.t === "stats" && list?.t === "list");
  assert.deepEqual(stats.items.map((c) => `${c.label} ${c.value}`), ["今日更新 6 部", "待看 5 部"]);
  assert.equal(list.rows.length, 5);
  assert.deepEqual(list.rows[0], { id: "1", title: "番 1", value: "", subtitle: "看到 9/28 集", actions: [{ call: "remind.next", label: "看完第 10 集", args: { subject: 1, ep: 10 } }], pin: true });
  assert.equal(list.rows[3]?.note, "还有 2 部, 到番剧记录看");
  assert.ok(!json(list).includes("番 4"));
  assert.equal(list.rows[4]?.toggle?.on, true);
});

test("今日更新: 今天没有更新说清, 开关还在", async () => {
  const { svc, bgm } = await setup();
  bgm.st.mode = "none";
  const v = await card(svc);
  assert.match(json(v.nodes), /"今日更新","value":"0 部","tone":"muted"/);
  assert.match(json(v.nodes), /在看的番今天都没有更新/);
});

test("今日更新: 未连接只给一行淡色提示, 不查在看", async () => {
  const { svc, bgm } = await setup(false);
  const v = await card(svc);
  assert.deepEqual(v.nodes, [{ t: "empty", text: "连接 Bangumi 后, 这里显示在看番的今日更新。", tone: "muted" }]);
  assert.equal(bgm.st.calls, 0);
});

test("今日更新: bgm 连不上或授权失效都静默, 一行淡色提示, 没有红条和重试", async () => {
  const { svc, bgm } = await setup();
  bgm.st.mode = "down";
  const down = json((await card(svc)).nodes);
  assert.match(down, /今日更新暂时取不到, 稍后自动再试/);
  assert.doesNotMatch(down, /"t":"banner"|"danger"|重试/);
  bgm.st.mode = "revoked";
  const r2 = await setup();
  r2.bgm.st.mode = "revoked";
  assert.match(json((await card(r2.svc)).nodes), /授权失效了, 到番剧记录重新连接/);
});

test("今日更新: 关掉后只留开关且不再查 bgm, 打开恢复; 删号清掉", async () => {
  const { svc, bgm } = await setup();
  const off = await actToday(svc, U, "remind.toggle", { on: false });
  assert.equal(off.toast, "已关闭今日更新提醒");
  const before = bgm.st.calls;
  const v = await card(svc);
  assert.equal(v.nodes.length, 1);
  assert.match(json(v.nodes), /"on":false/);
  assert.equal(bgm.st.calls, before);
  assert.equal(svc.remind?.purge(U), 1);
  assert.equal((await actToday(svc, U, "remind.toggle", { on: true })).toast, "已打开今日更新提醒");
  await assert.rejects(actToday(svc, U, "remind.toggle", {}), /缺少开关状态/);
});

test("今日更新: 看完下一集走进度写入, 卡片跟着变; 授权失效给提示不报错", async () => {
  const { svc, bgm } = await setup();
  const r = await actToday(svc, U, "remind.next", { subject: 1, ep: 10 });
  assert.equal(r.toast, "已标看过到第 10 集");
  assert.equal(bgm.st.patches, 1);
  assert.match(json(r.view?.nodes), /看到 10\/28 集/);
  bgm.st.mode = "revoked";
  assert.match(String((await actToday(svc, U, "remind.next", { subject: 1, ep: 11 })).toast), /授权失效/);
  await assert.rejects(actToday(svc, U, "remind.next", { subject: 1, ep: 0 }), /缺少条目或集数/);
});

test("今日更新带番剧记录的主色 (#2271): 总览卡片和番剧页同一种粉", async () => {
  const { bgmPlugin } = await import("../src/bgm/plugin");
  const { BGM_ACCENT } = await import("../src/bgm/constants");
  const { svc } = await setup();
  const v = await bgmPlugin.views![REMIND_VIEW]!.render(svc, U, {} as never);
  assert.equal(v.accent, BGM_ACCENT);
  expectView(v, { slot: "overview.card" });
});
