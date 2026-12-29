import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import type { PluginView, ViewNode, ViewReply } from "@hx-aioa/protocol";
import { memSql } from "./sql";

const { BgmClient } = await import("../src/bgm/client");
const { BgmService } = await import("../src/bgm/service");
const { BgmStore } = await import("../src/bgm/store");
const { actPage, renderPage } = await import("../src/bgm/view");
const { expectView } = await import("./expect-view");
const { cardsOf, flatNodes, railOf, tabOf } = await import("./bgm-nodes");
const { checkPluginView, checkViewPatch } = await import("@hx-aioa/protocol");

// 主页第二轮 (#bgm2): 按收藏状态分页签, 海报长按菜单改状态, 看完最后一话自动转看过, 回包只带局部替换
const U = "u-owner";
const PAT = "pat-secret-123";
const NOW = Date.UTC(2026, 11, 23, 4);
const EPS = 12;
const A = 101; // 在看, 看到 11 / 12
const B = 102; // 在看, 看到 3 / 12
const C = 201; // 想看
const epOf = (s: number, i: number) => s * 1000 + i;
const subject = (id: number) => ({ id, name: `n${id}`, name_cn: `中${id}`, eps: EPS, date: "2020-01-01", images: { common: `https://lain.bgm.tv/pic/${id}.jpg` } });
const FX_URL = new URL("../../protocol/fixtures/plugin-view/bgm-home.json", import.meta.url);

/** 假 bgm: 收藏按 type 过滤 (状态与集数可改), 记下每次改收藏状态 (POST) 与标集数 (PATCH)。 */
function fakeBgm() {
  const st = { rows: new Map([[A, { type: 3, ep: 11 }], [B, { type: 3, ep: 3 }], [C, { type: 1, ep: 0 }]]), posts: [] as { subject: number; type: number }[], patches: [] as number[][] };
  const ok = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    if (url.pathname === "/calendar") return ok([]);
    if (new Headers(init?.headers).get("Authorization") !== `Bearer ${PAT}`) return new Response("{}", { status: 401 });
    if (url.pathname === "/v0/me") return ok({ username: "loli" });
    if (url.pathname === "/v0/users/loli/collections") {
      const type = Number(url.searchParams.get("type"));
      const data = [...st.rows].filter(([, r]) => r.type === type).map(([id, r]) => ({ subject: subject(id), type: r.type, ep_status: r.ep, rate: 0, updated_at: "2026-12-01" }));
      return ok({ total: data.length, data });
    }
    const m = /^\/v0\/users\/-\/collections\/(\d+)(\/episodes)?$/.exec(url.pathname);
    if (m) {
      const id = Number(m[1]);
      const row = st.rows.get(id)!;
      if (m[2] && init?.method === "PATCH") {
        const ids = (JSON.parse(String(init.body)) as { episode_id: number[] }).episode_id;
        st.patches.push(ids);
        row.ep = Math.max(row.ep, ...ids.map((x) => x - id * 1000));
        return new Response(null, { status: 204 });
      }
      if (m[2]) return ok({ total: EPS, data: Array.from({ length: EPS }, (_, k) => ({ episode: { id: epOf(id, k + 1), type: 0, sort: k + 1 }, type: k < row.ep ? 2 : 0 })) });
      if (init?.method === "POST") {
        const type = (JSON.parse(String(init.body)) as { type: number }).type;
        st.posts.push({ subject: id, type });
        row.type = type;
        return new Response(null, { status: 204 });
      }
    }
    return new Response("{}", { status: 404 });
  };
  return { fetch: fetch as typeof globalThis.fetch, st };
}

async function setup() {
  const bgm = fakeBgm();
  const store = new BgmStore(memSql(), { link: "p_bgm_link", state: "p_bgm_state", cache: "p_bgm_cache", pending: "p_bgm_pending", want: "p_bgm_want", review: "p_bgm_review" });
  const svc = new BgmService(store, new BgmClient(bgm.fetch), { secret: "server-secret", app: null, now: () => NOW });
  await svc.putPat(U, PAT);
  return { svc, bgm, store };
}

type Group = Extract<ViewNode, { t: "group" }>;
const groupOf = (nodes: ViewNode[], title: string) => nodes.find((n): n is Group => n.t === "group" && n.title === title)!;
const idsOf = (g: Group | ViewNode | null | undefined) => cardsOf(g).map((p) => p.id);
const patchOf = (r: ViewReply | void, key: string) => r?.patch?.find((p) => p.key === key)?.node;

test("bgm 主页: 按收藏状态分页签 (在看默认在前), 每类一个带 key 的分组, 每张海报带长按菜单", async () => {
  const { svc } = await setup();
  const v: PluginView = await renderPage(svc, U, NOW);
  expectView(v, { slot: "space.panel" });
  assert.deepEqual(checkPluginView(v), []);
  const tabs = v.nodes[0]!;
  assert.ok(tabs.t === "tabs");
  assert.deepEqual(tabs.items.slice(0, 5).map((t) => t.title), ["在看", "想看", "看过", "搁置", "抛弃"]);
  assert.deepEqual(idsOf(groupOf(tabOf(v, "在看"), "在看")), [String(A), String(B)]);
  assert.deepEqual(idsOf(groupOf(tabOf(v, "想看"), "想看")), [String(C)]);
  const keys = flatNodes(v.nodes).flatMap((n) => (n.key ? [n.key] : []));
  assert.deepEqual(keys, ["grp:3", `card:${A}`, `card:${B}`, "grp:1", "grp:2", "grp:4", "grp:5"], "一类收藏一个可局部替换的分组, 在看每行一个 key (乐观补丁只换那一行)");
  assert.deepEqual(railOf(groupOf(tabOf(v, "在看"), "在看"))?.items.map((p) => p.id), [String(A), String(B)], "在看顶部继续观看 rail");
  const wish = groupOf(tabOf(v, "想看"), "想看").nodes[0]!;
  assert.ok(wish.t === "posters");
  const card = wish.items[0]!;
  assert.equal(card.quick, undefined, "不在看的卡不给看完下一话");
  assert.deepEqual(card.menu?.map((m) => m.label), ["标看过", "在看", "搁置", "抛弃", "取消收藏"]);
  assert.deepEqual(card.menu?.at(-1), { call: "uncollect", label: "取消收藏", tone: "danger", args: { subject: C } });
});

test("bgm 主页: 长按菜单改状态写对 type, 回包是两个分组的局部替换 (卡从原类移到新类), 再打开不转圈", async () => {
  const { svc, bgm } = await setup();
  await renderPage(svc, U, NOW);
  const r = await actPage(svc, U, "mark", { type: 4, poster: String(B) });
  assert.deepEqual(bgm.st.posts, [{ subject: B, type: 4 }], "菜单只带海报 id 也认");
  assert.equal(r?.toast, "已移到搁置");
  assert.equal(r?.view, undefined, "不回整页");
  assert.deepEqual(r?.patch?.map((p) => p.key).sort(), ["grp:3", "grp:4"]);
  assert.deepEqual(checkViewPatch(r?.patch), [], "patch 合协议");
  assert.deepEqual(idsOf(patchOf(r, "grp:3")), [String(A)], "移出在看");
  assert.deepEqual(idsOf(patchOf(r, "grp:4")), [String(B)], "进了搁置");
  const v = await renderPage(svc, U, NOW);
  assert.deepEqual(idsOf(groupOf(tabOf(v, "搁置"), "搁置")), [String(B)]);
  await actPage(svc, U, "mark", { subject: C, type: 3 });
  assert.deepEqual(bgm.st.posts.at(-1), { subject: C, type: 3 }, "想看改在看");
});

test("bgm 主页: 菜单标看过选全部标看过, 连集数一起标满再改状态", async () => {
  const { svc, bgm } = await setup();
  await renderPage(svc, U, NOW);
  const r = await actPage(svc, U, "mark", { subject: B, type: 2, all: true });
  assert.deepEqual(bgm.st.posts, [{ subject: B, type: 2 }]);
  assert.equal(bgm.st.patches.length, 1);
  assert.equal(bgm.st.rows.get(B)!.ep, EPS);
  assert.match(r?.toast ?? "", /已移到看过, 12 话都标看过了/);
  assert.deepEqual(idsOf(patchOf(r, "grp:2")), [String(B)]);
});

test("bgm 主页: 看完第 n 话只换在看分组 (卡上进度 +1); 看完最后一话自动转看过并提示, 卡移出在看", async () => {
  const { svc, bgm } = await setup();
  await renderPage(svc, U, NOW);
  const mid = await actPage(svc, U, "next", { subject: B, ep: 4 });
  assert.equal(mid?.view, undefined);
  assert.deepEqual(mid?.patch?.map((p) => p.key), ["grp:3"]);
  assert.match(JSON.stringify(patchOf(mid, "grp:3")), /"sub":"看过 4 · 全 12 话".*✓ 看完第 5 话/);
  assert.deepEqual(bgm.st.posts, [], "没看完不改状态");

  const last = await actPage(svc, U, "next", { subject: A, ep: EPS });
  assert.equal(last?.toast, "已移到看过");
  assert.deepEqual(bgm.st.posts, [{ subject: A, type: 2 }], "看完最后一话自动写看过");
  assert.deepEqual(last?.patch?.map((p) => p.key).sort(), ["grp:2", "grp:3"]);
  assert.deepEqual(checkViewPatch(last?.patch), []);
  assert.deepEqual(idsOf(patchOf(last, "grp:3")), [String(B)], "卡移出在看");
  assert.deepEqual(idsOf(patchOf(last, "grp:2")), [String(A)], "进了看过");
  const v = await renderPage(svc, U, NOW);
  assert.deepEqual(idsOf(groupOf(tabOf(v, "看过"), "看过")), [String(A)]);
});

test("bgm 主页样例 (#2351): 继续观看 rail + 追番 rows (选集, 看完第 n 话带乐观补丁) 与看完一话的局部回包, 两端截图共读", async () => {
  const { svc } = await setup();
  const view = await renderPage(svc, U, NOW);
  expectView(view, { slot: "space.panel" });
  const row = cardsOf(groupOf(tabOf(view, "在看"), "在看")).find((p) => p.id === String(B))!;
  assert.equal(row.quick?.optimistic?.[0]?.key, `card:${B}`, "样例里有一例乐观补丁");
  const reply = await actPage(svc, U, "next", { subject: B, ep: 4 });
  assert.deepEqual(checkViewPatch(reply?.patch), []);
  const fx = { 说明: "bgm 追番主页 (#2351 对齐 Animeko 追番页): view 是服务端 bgm 主页真实生成 (假 bgm 数据), 在看页签顶部继续观看 rail, 追番列表 rows 每行带 key, quick 带 optimistic; reply 是点看完第 4 话后的局部回包。", view, reply };
  if (process.env.BGM_FX) writeFileSync(FX_URL, `${JSON.stringify(fx, null, 1)}\n`);
  assert.deepEqual(JSON.parse(readFileSync(FX_URL, "utf8")), JSON.parse(JSON.stringify(fx)), "样例过期: BGM_FX=1 重跑本测试");
});
