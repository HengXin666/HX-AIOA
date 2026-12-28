import assert from "node:assert/strict";
import { test } from "node:test";
import { memSql } from "./sql";

const { BgmClient } = await import("../src/bgm/client");
const { BgmService } = await import("../src/bgm/service");
const { BgmStore } = await import("../src/bgm/store");
const { relatedOf, relatedNodes, sortRelated } = await import("../src/bgm/related");
const { actPage } = await import("../src/bgm/view");
const { expectView } = await import("./expect-view");

// 详情关联作品段 (#963): 有关联 / 无关联 / 未连接 / 接口报错 / 旧数据 / 点开进对应详情
const U = "u-owner";
const ID = 400602;
const DAY = 24 * 3_600_000;
const rel = (id: number, type: number, relation: string) => ({ id, type, name: `Sub ${id}`, name_cn: `关联 ${id}`, relation, images: { common: `https://lain.bgm.tv/pic/${id}.jpg` } });
const LIST = [rel(1, 1, "原作"), rel(2, 3, "片头曲"), rel(3, 2, "番外篇"), rel(4, 2, "续集"), { bad: true }];

function fakeBgm() {
  const st = { mode: "ok" as "ok" | "none" | "down" | "fail" | "many", calls: 0 };
  const ok = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
  const fetch = async (input: RequestInfo | URL): Promise<Response> => {
    const url = new URL(String(input));
    if (st.mode === "down") throw new Error("ECONNRESET");
    if (url.pathname === `/v0/subjects/${ID}/subjects` || url.pathname === "/v0/subjects/4/subjects") {
      st.calls++;
      if (st.mode === "fail") return new Response("{}", { status: 502 });
      return ok(st.mode === "none" ? [] : st.mode === "many" ? Array.from({ length: 15 }, (_, k) => rel(100 + k, 2, "衍生")) : LIST);
    }
    if (url.pathname === `/v0/subjects/${ID}` || url.pathname === "/v0/subjects/4") return ok({ id: Number(url.pathname.split("/").pop()), name: "Frieren", name_cn: "葬送的芙莉莲", eps: 28 });
    if (url.pathname === "/calendar") return ok([]);
    return new Response("{}", { status: 404 });
  };
  return { fetch: fetch as typeof globalThis.fetch, st };
}

function setup() {
  const bgm = fakeBgm();
  let now = Date.UTC(2026, 11, 21, 22);
  const store = new BgmStore(memSql(), { link: "p_bgm_link", state: "p_bgm_state", cache: "p_bgm_cache", pending: "p_bgm_pending", want: "p_bgm_want", review: "p_bgm_review" });
  const svc = new BgmService(store, new BgmClient(bgm.fetch), { secret: "server-secret", app: null, now: () => now });
  return { svc, bgm, tick: (ms: number) => (now += ms), now: () => now };
}
const json = (v: unknown) => JSON.stringify(v);

test("关联回包: 白名单读, 坏条目丢掉; 排序先动画, 剧情相关在前", () => {
  const list = relatedOf(LIST);
  assert.equal(list.length, 4);
  assert.deepEqual(sortRelated(list).map((r) => `${r.id}:${r.relation}`), ["4:续集", "3:番外篇", "1:原作", "2:片头曲"]);
  assert.deepEqual(relatedOf({ data: [] }), []);
});

test("关联作品段: 默认收起, 海报卡带关系角标与类别, 点开进对应详情, 未连接也给", async () => {
  const { svc, now } = setup();
  const [g] = await relatedNodes(svc, ID, now());
  assert.ok(g?.t === "section" && g.title === "关联作品" && g.fold === true && g.summary === "4 部");
  const wall = g.nodes[0];
  assert.ok(wall?.t === "posters");
  assert.deepEqual(wall.items[0], { id: "4", title: "关联 4", action: { call: "detail", label: "看详情", args: { subject: 4 } }, cover: "https://lain.bgm.tv/pic/4.jpg", sub: "动画", badge: { text: "续集", tone: "primary" } });
  assert.equal(wall.items[3]?.badge?.tone, "default");
  const r = await actPage(svc, U, "detail", { subject: ID });
  assert.ok(r && r.view);
  expectView(r.view, { slot: "space.panel" });
  assert.match(json(r.view.nodes), /"title":"关联作品".*"t":"posters"/);
  const next = await actPage(svc, U, "detail", { subject: 4 });
  assert.match(json(next?.view?.nodes), /葬送的芙莉莲/);
});

test("关联作品段: 没有关联说清; 多于 12 部只给 12 张并说还有几部", async () => {
  const { svc, bgm, now } = setup();
  bgm.st.mode = "none";
  assert.match(json(await relatedNodes(svc, ID, now())), /"summary":"0 部".*bgm.tv 上这部没有关联作品/);
  const b = setup();
  b.bgm.st.mode = "many";
  const [g] = await relatedNodes(b.svc, ID, b.now());
  assert.ok(g?.t === "section" && g.nodes[0]?.t === "posters" && g.nodes[0].items.length === 12);
  assert.match(json(g), /还有 3 部在 bgm.tv/);
});

test("关联作品段: 一天内不重复打 bgm; 过期后取不到先给旧的并提示", async () => {
  const { svc, bgm, tick, now } = setup();
  await relatedNodes(svc, ID, now());
  await relatedNodes(svc, ID, now());
  assert.equal(bgm.st.calls, 1);
  tick(DAY + 1);
  bgm.st.mode = "fail";
  const v = json(await relatedNodes(svc, ID, now()));
  assert.match(v, /bgm.tv 暂时连不上, 先显示上次的关联作品/);
  assert.match(v, /关联 4/);
});

test("关联作品段: 接口报错又没有旧的, 只在本段提示带重试, 详情其它段照常", async () => {
  const { svc, bgm, now } = setup();
  bgm.st.mode = "fail";
  const v = json(await relatedNodes(svc, ID, now()));
  assert.match(v, /关联作品暂时取不到: bgm.tv 返回 502/);
  assert.match(v, /"call":"detail","label":"重试","args":\{"subject":400602\}/);
  const r = await actPage(svc, U, "detail", { subject: ID });
  assert.match(json(r?.view?.nodes), /葬送的芙莉莲.*关联作品暂时取不到/);
});
