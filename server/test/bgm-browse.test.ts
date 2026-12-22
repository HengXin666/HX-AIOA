import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluginView, ViewNode } from "@hx-aioa/protocol";
import { memSql } from "./sql";

const { BgmClient } = await import("../src/bgm/client");
const { BgmService } = await import("../src/bgm/service");
const { BgmStore } = await import("../src/bgm/store");
const { actPage, renderPage } = await import("../src/bgm/view");
const { cleanQuery, weekdayCn } = await import("../src/bgm/browse");
const { expectView } = await import("./expect-view");
const { findNode } = await import("./bgm-nodes");
const { VIEW_AUTO_DEBOUNCE_MS, VIEW_TYPED_FIELDS } = await import("@hx-aioa/protocol");

const U = "u-anon";
// 2026-12-23 是周三 (东八区)
const NOW = Date.UTC(2026, 11, 23, 4);
const subject = (id: number, score = 7.5) => ({ id, name: `n${id}`, name_cn: `中${id}`, images: { common: `https://lain.bgm.tv/pic/${id}.jpg` }, rating: { score }, date: "2026-10-03" });

/** 假 bgm: 公开的 search 与 calendar 不看令牌; mode 切换无结果与网络不通, 记下搜索词。 */
function fakeBgm() {
  const state = { mode: "ok" as "ok" | "none" | "down", keywords: [] as string[] };
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    if (state.mode === "down") throw new Error("ECONNRESET");
    const ok = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
    if (url.pathname === "/calendar") return ok([{ weekday: { id: 1 }, items: [subject(1)] }, { weekday: { id: 3 }, items: [subject(30), subject(31, 0)] }]);
    if (url.pathname === "/v0/search/subjects") {
      state.keywords.push((JSON.parse(String(init?.body)) as { keyword: string }).keyword);
      return ok(state.mode === "none" ? { total: 0, data: [] } : { total: 2, data: [subject(7), subject(8, 0)] });
    }
    return new Response("{}", { status: 401 });
  };
  return { fetch: fetch as typeof globalThis.fetch, state };
}

function setup() {
  const bgm = fakeBgm();
  const clock = { now: NOW };
  const store = new BgmStore(memSql(), { link: "p_bgm_link", state: "p_bgm_state", cache: "p_bgm_cache", pending: "p_bgm_pending", want: "p_bgm_want", review: "p_bgm_review" });
  const svc = new BgmService(store, new BgmClient(bgm.fetch), { secret: "server-secret", app: null, now: () => clock.now });
  return { svc, bgm, clock };
}

// 未连接时搜索与放送在折叠的 "先逛逛" 段里 (#1069), 往里找
const groupOf = (v: PluginView, title: RegExp) => findNode(v, "group", (n) => title.test(n.title));
const searchForm = (v: PluginView) => findNode(v, "form", (n) => n.id === "search");
const json = (v: PluginView) => JSON.stringify(v.nodes);

async function search(svc: InstanceType<typeof BgmService>, q: string): Promise<PluginView> {
  const r = await actPage(svc, U, "search", { q });
  assert.ok(r && r.view);
  expectView(r.view, { slot: "space.panel" });
  return r.view;
}

test("bgm 搜索: 未连接时在 \"先逛逛\" 里, 搜索框自动提交, 结果是海报卡且段展开", async () => {
  const { svc, bgm } = setup();
  const home = await renderPage(svc, U, NOW);
  expectView(home, { slot: "space.panel" });
  const explore = home.nodes.at(-1)!;
  assert.ok(explore.t === "section" && explore.title === "先逛逛" && explore.fold === true);
  const first = explore.nodes[0]!;
  assert.ok(first.t === "form" && first.id === "search" && first.auto === true);
  assert.equal(first.fields[0]!.type, "text");
  assert.ok(VIEW_TYPED_FIELDS.includes("text") && VIEW_AUTO_DEBOUNCE_MS >= 300);
  assert.match(json(home), /连接并验证/);
  const v = await search(svc, "  芙莉莲 ");
  assert.deepEqual(bgm.state.keywords, ["芙莉莲"]);
  const f = searchForm(v)!;
  assert.ok(f.fields[0]!.value === "芙莉莲");
  assert.ok(!findNode(v, "section", (n) => n.title === "先逛逛")!.fold, "有搜索词时展开");
  const g = groupOf(v, /搜索/)!;
  assert.equal(g.title, '搜索 "芙莉莲"');
  assert.equal(g.count, "2 部");
  const wall = g.nodes[0]!;
  assert.ok(wall.t === "posters");
  assert.deepEqual(wall.items[0], { id: "7", title: "中7", cover: "https://lain.bgm.tv/pic/7.jpg", sub: "★ 7.5", action: { call: "detail", label: "看详情", args: { subject: 7 } } });
  assert.equal(wall.items[1]!.sub, "2026-10-03");
});

test("bgm 搜索: 同一个词 30 分钟内不重复打 bgm; 清空搜索词只留搜索框; 过长的词截断", async () => {
  const { svc, bgm } = setup();
  await search(svc, "孤独摇滚");
  await search(svc, "孤独摇滚");
  assert.equal(bgm.state.keywords.length, 1);
  const empty = await search(svc, "   ");
  assert.equal(groupOf(empty, /搜索/), undefined);
  assert.equal(cleanQuery("x".repeat(100)).length, 64);
  assert.equal(cleanQuery(42), "");
});

test("bgm 搜索: 没结果说清怎么办; bgm 连不上有错误条与带词的重试, 有旧结果就提示后照常显示", async () => {
  const { svc, bgm, clock } = setup();
  bgm.state.mode = "none";
  assert.match(json(await search(svc, "不存在的番")), /没找到和 \\"不存在的番\\" 相关的动画/);
  bgm.state.mode = "down";
  const down = await search(svc, "芙莉莲");
  assert.match(json(down), /"tone":"danger"/);
  assert.match(json(down), /"call":"search","label":"重试","args":\{"q":"芙莉莲"\}/);
  bgm.state.mode = "ok";
  await search(svc, "芙莉莲");
  bgm.state.mode = "down";
  clock.now = NOW + 3_600_000;
  const stale = await search(svc, "芙莉莲");
  assert.match(json(stale), /"t":"banner","tone":"warning"/);
  assert.equal(groupOf(stale, /搜索/)!.count, "2 部");
});

test("bgm 每日放送: 7 页从今天排起, 标签带条数, 每页是海报墙, 没放送的天说清", async () => {
  const { svc } = setup();
  assert.equal(weekdayCn(NOW), 3);
  const v = await renderPage(svc, U, NOW);
  const g = groupOf(v, /每日放送/)!;
  const tabs = g.nodes[0]!;
  assert.ok(tabs.t === "tabs");
  assert.deepEqual(tabs.items.map((t) => t.title), ["今天", "周四", "周五", "周六", "周日", "周一", "周二"]);
  assert.deepEqual(tabs.items.map((t) => t.badge), ["2", "0", "0", "0", "0", "1", "0"]);
  const today = tabs.items[0]!.nodes[0]!;
  assert.ok(today.t === "posters");
  assert.deepEqual(today.items.map((p) => p.title), ["中30", "中31"]);
  const thu = tabs.items[1]!.nodes[0]!;
  assert.ok(thu.t === "posters" && thu.items.length === 0 && /没有新番/.test(thu.empty ?? ""));
});

test("bgm 每日放送: bgm 连不上时有旧表就提示, 没有就是错误条与重试, 不白屏", async () => {
  const { svc, bgm, clock } = setup();
  bgm.state.mode = "down";
  const down = await renderPage(svc, U, NOW);
  expectView(down, { slot: "space.panel" });
  assert.match(json(down), /读不到每日放送/);
  assert.match(json(down), /"call":"calendar"/);
  assert.equal(await actPage(svc, U, "calendar", {}), undefined);
  bgm.state.mode = "ok";
  await renderPage(svc, U, NOW);
  bgm.state.mode = "down";
  clock.now = NOW + 7 * 3_600_000;
  const stale = await renderPage(svc, U, clock.now);
  expectView(stale, { slot: "space.panel" });
  assert.match(json(stale), /先显示上次的放送表/);
  assert.ok(groupOf(stale, /每日放送/));
});
