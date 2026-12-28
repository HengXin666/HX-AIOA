import assert from "node:assert/strict";
import { test } from "node:test";
import { applyViewPatch, checkPluginView, checkViewPatch, MAX_VIEW_LIST } from "@hx-aioa/protocol";
import { memSql } from "./sql";

const { BgmClient } = await import("../src/bgm/client");
const { BgmService } = await import("../src/bgm/service");
const { BgmStore } = await import("../src/bgm/store");
const { BgmEpisodes } = await import("../src/bgm/episodes");
const { actPage } = await import("../src/bgm/view");
const { ui } = await import("../src/plugins/sdk/view");
const { expectView } = await import("./expect-view");

// 详情集数格子与单集状态 (#942): 点一集切换, 批量标到某集, 写回失败留待写可重试, 授权失效不丢, 未连接引导连接
const U = "u-owner";
const PAT = "pat-secret-123";
const SID = 443106;
const EPS = 13;
const epId = (i: number) => 7000 + i;
// 2026-12-22 04:00 东八区; 第 12, 13 集还没放送
const NOW = Date.UTC(2026, 11, 21, 20);
const airOf = (i: number) => (i >= 12 ? `2027-01-${String(i - 6).padStart(2, "0")}` : `2026-10-${String(i + 5).padStart(2, "0")}`);

/** 假 bgm: 章节收藏 (看过 1..4), 单集 PUT, 批量 PATCH; mode 切换写失败 (502), 网络不通, 令牌失效。 */
function fakeBgm() {
  const st = { mode: "ok" as "ok" | "fail" | "down" | "revoked", done: new Set([1, 2, 3, 4]), puts: [] as [number, number][], n: EPS };
  const ok = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    if (st.mode === "down") throw new Error("ECONNRESET");
    // 条目资料是公开接口, 不带令牌
    if (url.pathname === `/v0/subjects/${SID}`) return ok({ id: SID, name: "Test", name_cn: "测试番", eps: EPS });
    if (st.mode === "revoked" || new Headers(init?.headers).get("Authorization") !== `Bearer ${PAT}`) return new Response("{}", { status: 401 });
    if (url.pathname === "/v0/me") return ok({ username: "loli" });
    if (url.pathname === `/v0/users/loli/collections/${SID}`) return ok({ subject_id: SID, type: 3, ep_status: st.done.size });
    const one = url.pathname.match(/^\/v0\/users\/-\/collections\/-\/episodes\/(\d+)$/);
    if (one && init?.method === "PUT") {
      if (st.mode === "fail") return new Response("{}", { status: 502 });
      const i = Number(one[1]) - 7000;
      const type = (JSON.parse(String(init.body)) as { type: number }).type;
      st.puts.push([i, type]);
      if (type === 2) st.done.add(i);
      else st.done.delete(i);
      return new Response(null, { status: 204 });
    }
    if (url.pathname === `/v0/users/-/collections/${SID}/episodes`) {
      if (init?.method === "PATCH") {
        if (st.mode === "fail") return new Response("{}", { status: 502 });
        for (const id of (JSON.parse(String(init.body)) as { episode_id: number[] }).episode_id) st.done.add(id - 7000);
        return new Response(null, { status: 204 });
      }
      return ok({ data: Array.from({ length: st.n }, (_, k) => ({ episode: { id: epId(k + 1), type: 0, sort: k + 1, airdate: airOf(k + 1), comment: k === 5 ? 1234 : (k + 1) * 10 }, type: st.done.has(k + 1) ? 2 : 0 })) });
    }
    return new Response("{}", { status: 404 });
  };
  return { fetch: fetch as typeof globalThis.fetch, st };
}

async function setup(linked = true) {
  const bgm = fakeBgm();
  const sql = memSql();
  const store = new BgmStore(sql, { link: "p_bgm_link", state: "p_bgm_state", cache: "p_bgm_cache", pending: "p_bgm_pending", want: "p_bgm_want", review: "p_bgm_review" });
  const svc = new BgmService(store, new BgmClient(bgm.fetch), { secret: "server-secret", app: { id: "a", secret: "s", redirect: "https://aioa.example/?bgm=callback" }, now: () => NOW });
  svc.eps = new BgmEpisodes(sql, "p_bgm_eps", svc, () => NOW);
  if (linked) await actPage(svc, U, "pat", { token: PAT });
  return { svc, bgm, eps: svc.eps };
}

const section = async (eps: InstanceType<typeof BgmEpisodes>) => {
  const nodes = await eps.nodes(U, SID);
  expectView(ui.view([ui.section("集数", nodes)]), { slot: "space.panel" });
  return nodes;
};
const gridOf = (nodes: Awaited<ReturnType<typeof section>>) => {
  const g = nodes.find((n) => n.t === "grid");
  assert.ok(g && g.t === "grid");
  return g;
};

test("格子节点: label 最多 4 个字, on / tone / dim 类型要对", () => {
  const ok = ui.view([ui.grid([{ id: "1", label: "12", on: true, tone: "warning", dim: false, note: "第 12 集" }], { title: "正片" })]);
  assert.deepEqual(checkPluginView(ok), []);
  assert.match(checkPluginView(ui.view([ui.grid([{ id: "1", label: "第十二话呀" }])])).join(), /1 到 4 个字/);
  assert.match(checkPluginView(ui.view([ui.grid([{ id: "1", label: "1", on: "yes" as unknown as boolean }])])).join(), /on \/ dim \/ tone \/ note/);
  assert.deepEqual(checkPluginView(ui.view([ui.grid([{ id: "1", label: "5", next: true, count: "1.2k" }])])), [], "next 与讨论数 (#2204)");
  assert.match(checkPluginView(ui.view([ui.grid([{ id: "1", label: "5", count: "123456" }])])).join(), /至多 5 字/);
});

test("bgm 剧集格 (#2204): 看过 on, 下一话描边, 已播没看普通格, 未播虚线不可点, 讨论数, 点格子标到这一话, 长按菜单", async () => {
  const { eps } = await setup();
  const nodes = await section(eps);
  const g = gridOf(nodes);
  assert.equal(g.title, "正片 13 集");
  assert.equal(g.note, "看过 4");
  assert.equal(g.items.length, EPS);
  const [done, next, plain, unaired] = [g.items[3]!, g.items[4]!, g.items[5]!, g.items[11]!];
  assert.equal(done.on, true);
  assert.equal(done.note, "第 4 话 · 看过 · 40 条讨论");
  assert.equal(done.count, "40");
  assert.deepEqual(done.action, { call: "ep.mark", label: "第 4 话标成没看", args: { subject: SID, ep: epId(4), done: false } });
  assert.equal(next.next, true, "第一格没看且已播的是下一话");
  assert.equal(next.on, undefined);
  assert.deepEqual(next.action, { call: "ep.upto", label: "标看过到第 5 话", args: { subject: SID, upto: 5 } }, "点格子标到这一话");
  assert.deepEqual(g.menu?.map((a) => a.label), ["只标这一话看过", "想看这一话", "抛弃这一话", "标成没看", "打开讨论"], "长按 / 右键菜单整格共用一份");
  assert.equal(plain.next, undefined, "只有一格是下一话");
  assert.equal(plain.count, "1.2k");
  assert.equal(unaired.dim, true);
  assert.equal(unaired.action, undefined, "未播不能点");
  assert.match(String(unaired.note), /2027-01-06 放送/);
  assert.ok(nodes.some((n) => n.t === "form" && n.id === "upto" && n.sheet === "标看过到第几集…"), "标到第几集收成一个按钮, 点开弹层");
});

test("bgm 剧集格菜单: 想看 / 抛弃这一话写对单集状态, 打开讨论跳 bgm 这一话", async () => {
  const { bgm, svc } = await setup();
  assert.equal((await actPage(svc, U, "ep.mark", { subject: SID, cell: String(epId(6)), done: false, type: 1 }))?.toast, "已标成想看");
  assert.equal((await actPage(svc, U, "ep.mark", { subject: SID, cell: String(epId(7)), done: false, type: 3 }))?.toast, "已标成抛弃");
  assert.deepEqual(bgm.st.puts, [
    [6, 1],
    [7, 3],
  ]);
  assert.equal((await actPage(svc, U, "ep.talk", { subject: SID, cell: String(epId(5)) }))?.go, `https://bgm.tv/ep/${epId(5)}`);
});

test("bgm 单集: 点一集写回 bgm (看过 / 没看), 成功后格子跟着变, 收藏缓存作废", async () => {
  const { eps, bgm, svc } = await setup();
  assert.equal((await actPage(svc, U, "ep.mark", { subject: SID, ep: epId(5), done: true }))?.toast, "已标成看过");
  assert.equal((await actPage(svc, U, "ep.mark", { subject: SID, ep: epId(2), done: false }))?.toast, "已标成没看");
  assert.deepEqual(bgm.st.puts, [
    [5, 2],
    [2, 0],
  ]);
  const g = gridOf(await section(eps));
  assert.equal(g.items[4]?.on, true);
  assert.equal(g.items[1]?.on, undefined);
  assert.equal(g.note, "看过 4");
  assert.deepEqual(eps.pending(U), []);
});

test("bgm 批量: 标看过到第 8 集, 前面没标的一次标上", async () => {
  const { eps, svc } = await setup();
  assert.equal((await actPage(svc, U, "ep.upto", { subject: SID, upto: 8 }))?.toast, "已标看过到第 8 集");
  assert.equal(gridOf(await section(eps)).note, "看过 8");
  await assert.rejects(actPage(svc, U, "ep.upto", { subject: SID, upto: 0 }), /正整数/);
});

test("bgm 单集: 写回失败不丢, 格子先显示改后的状态与待写回色点, 恢复后重试写上", async () => {
  const { eps, bgm, svc } = await setup();
  bgm.st.mode = "fail";
  assert.equal((await actPage(svc, U, "ep.mark", { subject: SID, ep: epId(6), done: true }))?.toast, "先记在本地, bgm.tv 没写上, 可以重试写回");
  bgm.st.mode = "ok";
  const nodes = await section(eps);
  const g = gridOf(nodes);
  assert.equal(g.items[5]?.on, true);
  assert.equal(g.items[5]?.tone, "warning");
  assert.equal(g.note, "看过 5 · 1 集待写回");
  const banner = nodes.find((n) => n.t === "banner");
  assert.ok(banner && banner.t === "banner" && /1 集的状态先记在本地, 还没写回 bgm.tv。bgm.tv 返回 502/.test(banner.text));
  assert.equal(banner.action?.call, "ep.sync");
  assert.equal((await actPage(svc, U, "ep.sync", { subject: SID }))?.toast, "已写回 bgm.tv");
  assert.deepEqual(eps.pending(U), []);
  assert.ok(bgm.st.done.has(6));
  bgm.st.mode = "down";
  assert.equal(await eps.mark(U, SID, epId(7), true), false);
  assert.match(eps.pending(U)[0]?.error ?? "", /连不上 bgm.tv/);
  assert.match(JSON.stringify(await section(eps)), /"看过 6 · 1 集待写回"/, "章节缓存还在: 照常给格子, 待写叠上");
  svc.store.prune("e:", Infinity);
  assert.match(JSON.stringify(await section(eps)), /读不到集数: 连不上 bgm.tv/, "缓存过期又连不上才报错");
});

test("bgm 单集: 授权失效提示重新连接, 待写留着; 删号清掉", async () => {
  const { eps, bgm, svc } = await setup();
  bgm.st.mode = "revoked";
  assert.match(String((await actPage(svc, U, "ep.mark", { subject: SID, ep: epId(5), done: true }))?.toast), /授权失效.*重新连接/);
  assert.equal(eps.pending(U).length, 1);
  assert.match(JSON.stringify(await section(eps)), /需要重新连接/);
  assert.equal(eps.purge(U), 1);
});

test("bgm 单集: 未连接只给引导连接, 不出格子; 接口直接拦", async () => {
  const { eps } = await setup(false);
  const nodes = await section(eps);
  assert.ok(!nodes.some((n) => n.t === "grid"));
  assert.match(JSON.stringify(nodes), /"call":"home","label":"去连接"/);
  await assert.rejects(eps.mark(U, SID, epId(5), true), /还没连接/);
});

test("bgm 详情页接上集数段: 连上了详情里有格子, 点一集回包只换格子与进度 (#2204)", async () => {
  const { svc } = await setup();
  const r = await actPage(svc, U, "detail", { subject: SID });
  assert.ok(r && r.view);
  expectView(r.view, { slot: "space.panel" });
  assert.match(JSON.stringify(r.view.nodes), /"title":"集数".*"t":"grid"/);
  const m = await actPage(svc, U, "ep.mark", { subject: SID, ep: epId(5), done: true });
  assert.equal(m?.toast, "已标成看过");
  assert.equal(m?.view, undefined, "不回整页");
  assert.deepEqual(m?.patch?.map((p) => p.key), ["track", "eps", "rate"]);
  const page = JSON.stringify(r.view.nodes);
  for (const p of m!.patch!) assert.ok(page.includes(`"key":"${p.key}"`), `详情里有键 ${p.key}`);
  const eps = m!.patch![1]!.node;
  assert.ok(eps?.t === "section" && eps.nodes.some((n) => n.t === "grid" && n.key === "grid"));
  assert.match(JSON.stringify(eps), /"id":"7005","label":"5","note":"第 5 话 · 看过 · 50 条讨论","on":true/);
  assert.deepEqual(checkViewPatch(m!.patch!), []);
  const applied = applyViewPatch(r.view, m!.patch!);
  assert.ok(applied, "宿主按键换得上, 不退回整页重取");
  assert.deepEqual(checkPluginView(applied), []);
  expectView(ui.view(m!.patch!.map((p) => p.node!)), { slot: "space.panel" });
  const up = await actPage(svc, U, "ep.upto", { subject: SID, upto: 8 });
  assert.deepEqual(up?.patch?.map((p) => p.key), ["track", "eps", "rate"], "标到第几集同样只换这几块");
});

test("bgm 详情页未连接: 只有我的段的引导连接, 不出集数段", async () => {
  const { svc } = await setup(false);
  const r = await actPage(svc, U, "detail", { subject: SID });
  assert.ok(r && r.view);
  assert.doesNotMatch(JSON.stringify(r.view.nodes), /"title":"集数"/);
});

test("bgm 长剧集 (#2271): 1000 集只给 200 格, 从第一格没看的起, 靠近末尾往前补满, 详情界面合法", async () => {
  const { svc, bgm, eps } = await setup();
  bgm.st.n = 1000;
  const r = await actPage(svc, U, "detail", { subject: SID });
  assert.ok(r && r.view);
  expectView(r.view, { slot: "space.panel" });
  const g = gridOf(await section(eps));
  assert.equal(g.title, "正片 1000 集");
  assert.equal(g.items.length, MAX_VIEW_LIST);
  assert.deepEqual([g.items[0]!.label, g.items.at(-1)!.label], ["5", "204"]);
  assert.equal(g.items[0]!.next, true);
  assert.deepEqual(g.items[0]!.action?.args, { subject: SID, upto: 5 }, "点格子标到的仍是这一话在全部里的位置");
  assert.equal(g.note, "看过 4 · 只显示第 5 到 204 话, 其余用下面标到第几集");
  for (let i = 1; i <= 990; i++) bgm.st.done.add(i);
  svc.store.prune("e:", Infinity);
  const tail = gridOf(await section(eps));
  assert.deepEqual([tail.items[0]!.label, tail.items.at(-1)!.label], ["801", "1000"]);
});
