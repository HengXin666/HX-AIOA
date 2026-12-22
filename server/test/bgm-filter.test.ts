import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluginView, ViewNode, ViewReply } from "@hx-aioa/protocol";
import { memSql } from "./sql";

const { BgmClient } = await import("../src/bgm/client");
const { BgmService } = await import("../src/bgm/service");
const { BgmStore } = await import("../src/bgm/store");
const { actPage } = await import("../src/bgm/view");
const { filterOf, filterBody, filterSummary } = await import("../src/bgm/filter");
const { expectView } = await import("./expect-view");
const { findNode, flatNodes } = await import("./bgm-nodes");

const U = "u-owner";
const NOW = Date.UTC(2026, 11, 23, 4);
const sub = (id: number) => ({ id, name: `n${id}`, name_cn: `中${id}`, images: { common: `https://lain.bgm.tv/pic/${id}.jpg` }, rating: { score: 8 } });

/** 假 bgm: 记下每次搜索的请求体; mode 切换有结果, 无结果, 500。 */
function fakeBgm() {
  const state = { mode: "ok" as "ok" | "none" | "fail", bodies: [] as Record<string, unknown>[] };
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const ok = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
    if (url.pathname === "/calendar") return ok([]);
    if (url.pathname === "/v0/search/subjects") {
      state.bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      if (state.mode === "fail") return new Response("{}", { status: 500 });
      const data = state.mode === "none" ? [] : [sub(1), sub(2)];
      return ok({ total: data.length, data });
    }
    return new Response("{}", { status: 404 });
  };
  return { fetch: fetch as typeof globalThis.fetch, state };
}

function setup() {
  const bgm = fakeBgm();
  const store = new BgmStore(memSql(), { link: "p_bgm_link", state: "p_bgm_state", cache: "p_bgm_cache", pending: "p_bgm_pending", want: "p_bgm_want", review: "p_bgm_review" });
  const svc = new BgmService(store, new BgmClient(bgm.fetch), { secret: "server-secret", app: null, now: () => NOW });
  return { svc, bgm };
}

const viewOf = (r: ViewReply | void): PluginView => {
  assert.ok(r && r.view);
  expectView(r.view, { slot: "space.panel" });
  return r.view;
};
const json = (v: PluginView) => JSON.stringify(v.nodes);
const filterSection = (v: PluginView) => {
  const s = findNode(v, "section", (n) => n.title === "筛选");
  assert.ok(s, "有筛选段");
  return s;
};
const search = async (svc: InstanceType<typeof BgmService>, args: Record<string, string>) => viewOf(await actPage(svc, U, "search", args));

test("bgm 筛选: 解析类型, 年份, 标签 (去重, 至多 3 个), 排序; 不合法的值当作不限", () => {
  const f = filterOf({ kind: "剧场版", year: "2024", tags: "治愈, 奇幻 治愈 日常 校园", sort: "score" }, NOW);
  assert.deepEqual(f, { kind: "剧场版", year: 2024, tags: ["治愈", "奇幻", "日常"], sort: "score" });
  assert.deepEqual(filterBody(f), { filter: { meta_tags: ["剧场版"], air_date: [">=2024-01-01", "<2025-01-01"], tag: ["治愈", "奇幻", "日常"] }, sort: "score" });
  assert.equal(filterSummary(f), "剧场版 · 2024 · 治愈 · 奇幻 · 日常 · 按评分");
  assert.deepEqual(filterOf({ kind: "电视剧", year: "1800", tags: "长".repeat(21), sort: "drop table" }, NOW), { kind: "", year: 0, tags: [], sort: "match" });
  assert.deepEqual(filterBody(filterOf({}, NOW)), { filter: {} });
  assert.equal(filterSummary(filterOf({}, NOW)), "不限");
});

test("bgm 筛选: 有搜索词时结果上方是默认收起的筛选段, 收起一行写当前筛选, 表单自动提交且带上搜索词", async () => {
  const { svc } = setup();
  const v = await search(svc, { q: "芙莉莲" });
  const s = filterSection(v);
  assert.equal(s.fold, true);
  assert.equal(s.summary, "不限");
  const f = s.nodes[0]!;
  assert.ok(f.t === "form" && f.id === "filter" && f.auto === true);
  assert.deepEqual(f.fields.map((x) => x.name), ["kind", "year", "tags", "sort"]);
  assert.equal(f.fields[1]!.options![1]!.value, "2026");
  assert.deepEqual(f.actions[0]!.args, { q: "芙莉莲" });
  const all = flatNodes(v.nodes);
  assert.ok(all.indexOf(s) < all.findIndex((n) => n.t === "group" && n.title.startsWith("搜索")));
  assert.doesNotMatch(json(await search(svc, { q: "" })), /"title":"筛选"/);
});

test("bgm 筛选: 组合筛选变成 bgm 请求的 filter 与 sort, 仍只搜动画; 搜索框带上筛选, 换词不丢; 缓存按筛选分开", async () => {
  const { svc, bgm } = setup();
  const args = { q: "芙莉莲", kind: "TV", year: "2023", tags: "奇幻", sort: "rank" };
  const v = await search(svc, args);
  assert.deepEqual(bgm.state.bodies.at(-1), { keyword: "芙莉莲", sort: "rank", filter: { meta_tags: ["TV"], air_date: [">=2023-01-01", "<2024-01-01"], tag: ["奇幻"], type: [2] } });
  assert.equal(filterSection(v).summary, "TV · 2023 · 奇幻 · 按排名");
  const box = findNode(v, "form", (n) => n.id === "search")!;
  assert.ok(box);
  assert.deepEqual(box.actions[0]!.args, { kind: "TV", year: "2023", tags: "奇幻", sort: "rank" });
  const w = findNode(v, "group", (n) => n.title === '搜索 "芙莉莲"');
  assert.ok(w && w.t === "group" && w.nodes[0]!.t === "posters" && w.nodes[0]!.items[0]!.action?.call === "detail");
  await search(svc, args);
  assert.equal(bgm.state.bodies.length, 1);
  await search(svc, { q: "芙莉莲" });
  assert.equal(bgm.state.bodies.length, 2);
  assert.deepEqual(bgm.state.bodies.at(-1), { keyword: "芙莉莲", filter: { type: [2] } });
});

test("bgm 筛选: 筛选下无结果写明放宽筛选; 不筛选无结果仍是换个叫法", async () => {
  const { svc, bgm } = setup();
  bgm.state.mode = "none";
  assert.match(json(await search(svc, { q: "芙莉莲", kind: "OVA", year: "1995" })), /没找到 \\"芙莉莲\\" 下符合 \\"OVA · 1995\\" 的动画, 放宽筛选试试/);
  assert.match(json(await search(svc, { q: "不存在的番" })), /换个叫法试试/);
});

test("bgm 筛选: 接口报错给错误条, 重试带搜索词与筛选, 筛选段仍在可改", async () => {
  const { svc, bgm } = setup();
  bgm.state.mode = "fail";
  const v = await search(svc, { q: "芙莉莲", sort: "score" });
  assert.match(json(v), /搜索失败: bgm.tv 返回 500/);
  assert.match(json(v), /"call":"search","label":"重试","args":\{"q":"芙莉莲","kind":"","year":"","tags":"","sort":"score"\}/);
  assert.equal(filterSection(v).summary, "按评分");
});
