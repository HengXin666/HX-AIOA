import assert from "node:assert/strict";
import { test } from "node:test";
import { memSql } from "./sql";

const { BgmClient } = await import("../src/bgm/client");
const { BgmService } = await import("../src/bgm/service");
const { BgmStore } = await import("../src/bgm/store");
const { graphGroups, graphNodes } = await import("../src/bgm/graph");
const { relatedOf } = await import("../src/bgm/related");
const { actPage } = await import("../src/bgm/view");
const { expectView } = await import("./expect-view");

// 关系图谱第一片 (#978): 分组 / 系列线 / 无关系 / 未连接 / 接口报错 / 点开进详情
const U = "u-owner";
const ID = 400602;
const rel = (id: number, type: number, relation: string) => ({ id, type, name: `Sub ${id}`, name_cn: `关联 ${id}`, relation, images: { common: `https://lain.bgm.tv/pic/${id}.jpg` } });
const LIST = [rel(1, 2, "续集"), rel(2, 1, "原作"), rel(3, 2, "前传"), rel(4, 3, "片头曲"), rel(5, 2, "番外篇"), rel(6, 4, "游戏"), rel(7, 2, "衍生"), rel(8, 6, "其它"), rel(9, 2, "续集"), rel(10, 1, "衍生")];

function fakeBgm() {
  const st = { mode: "ok" as "ok" | "none" | "fail" };
  const ok = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
  const fetch = async (input: RequestInfo | URL): Promise<Response> => {
    const url = new URL(String(input));
    if (url.pathname === `/v0/subjects/${ID}/subjects`) return st.mode === "fail" ? new Response("{}", { status: 502 }) : ok(st.mode === "none" ? [] : LIST);
    if (url.pathname === `/v0/subjects/${ID}/characters`) return ok([]);
    if (url.pathname.startsWith("/v0/subjects/")) return ok({ id: Number(url.pathname.split("/")[3]), name: "Frieren", name_cn: "葬送的芙莉莲", eps: 28 });
    if (url.pathname === "/calendar") return ok([]);
    return new Response("{}", { status: 404 });
  };
  return { fetch: fetch as typeof globalThis.fetch, st };
}

function setup() {
  const bgm = fakeBgm();
  const store = new BgmStore(memSql(), { link: "p_bgm_link", state: "p_bgm_state", cache: "p_bgm_cache", pending: "p_bgm_pending", want: "p_bgm_want", review: "p_bgm_review" });
  const svc = new BgmService(store, new BgmClient(bgm.fetch), { secret: "server-secret", app: null, now: () => Date.UTC(2026, 11, 21, 23) });
  return { svc, bgm };
}
const json = (v: unknown) => JSON.stringify(v);
const graphOf = (nodes: { t: string; title?: string }[]) => nodes.find((n) => n.t === "section" && n.title === "关系图谱");

test("图谱分组: 系列线前传在上本作居中续集在下, 其余按五类与其他, 每个条目只进一组", () => {
  const g = graphGroups(relatedOf(LIST));
  assert.deepEqual(g.map((x) => `${x.title}:${x.rows.map((r) => r.id).join(",")}`), ["系列:3,self,1,9", "主线与番外:5", "原作与改编:2,10", "衍生:7", "音乐:4", "游戏:6", "其他:8"]);
  const series = g[0]!.rows;
  assert.deepEqual(series[0], { id: "3", title: "关联 3", subtitle: "↑ 前传 · 动画", value: "", actions: [{ call: "detail", label: "看详情", args: { subject: 3 } }], pin: true });
  assert.deepEqual(series[1], { id: "self", title: "本作", subtitle: "你正在看的这部", value: "", dim: true });
  assert.equal(series[2]!.subtitle, "↓ 续集 · 动画");
  assert.equal(g.flatMap((x) => x.rows).filter((r) => r.id !== "self").length, LIST.length);
});

test("图谱: 没有前传续集时不出系列线; 没有关联不出图谱段", () => {
  const g = graphGroups(relatedOf([rel(2, 1, "原作"), rel(4, 3, "片头曲")]));
  assert.deepEqual(g.map((x) => x.title), ["原作与改编", "音乐"]);
  assert.deepEqual(graphNodes([]), []);
});

test("详情里的关系图谱: 在关联作品之后, 默认收起, 摘要写各组条数, 行点开进对应详情; 未连接也给", async () => {
  const { svc } = setup();
  const r = await actPage(svc, U, "detail", { subject: ID });
  assert.ok(r && r.view);
  expectView(r.view, { slot: "space.panel" });
  const g = graphOf(r.view.nodes);
  assert.ok(g && g.t === "section");
  assert.equal(g.fold, true);
  assert.equal(g.summary, "系列 3 · 主线与番外 1 · 原作与改编 2 · 衍生 1 · 音乐 1 · 游戏 1 · 其他 1");
  const at = r.view.nodes.indexOf(g);
  assert.ok(r.view.nodes[at - 1]?.t === "section" && (r.view.nodes[at - 1] as { title: string }).title === "关联作品");
  const next = await actPage(svc, U, "detail", { subject: 3 });
  assert.match(json(next?.view?.nodes), /葬送的芙莉莲/);
});

test("详情里的关系图谱: 没有关联不出, 接口报错不出 (关联作品段给提示), 详情其它段照常", async () => {
  const { svc, bgm } = setup();
  bgm.st.mode = "none";
  const none = await actPage(svc, U, "detail", { subject: ID });
  assert.equal(graphOf(none?.view?.nodes ?? []), undefined);
  assert.match(json(none?.view?.nodes), /bgm.tv 上这部没有关联作品/);
  const b = setup();
  b.bgm.st.mode = "fail";
  const down = await actPage(b.svc, U, "detail", { subject: ID });
  assert.equal(graphOf(down?.view?.nodes ?? []), undefined);
  assert.match(json(down?.view?.nodes), /葬送的芙莉莲.*关联作品暂时取不到/);
});

test("图谱: 一组关联很多 (#2271 柯南有几百部) 时截到组上限, 末行写还有几部, 计数仍按全部", () => {
  const many = Array.from({ length: 259 }, (_, i) => rel(100 + i, 3, "片头曲"));
  const g = graphGroups(relatedOf(many));
  const music = g.find((x) => x.title === "音乐")!;
  assert.equal(music.total, 259);
  assert.ok(music.rows.length <= 60);
  assert.equal(music.rows.at(-1)!.id, "more");
  assert.match(music.rows.at(-1)!.title, /还有 \d+ 部没列出/);
  assert.equal(music.rows.length - 1 + Number(/还有 (\d+) 部/.exec(music.rows.at(-1)!.title)![1]), 259);
});
