import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluginView, ViewNode, ViewReply } from "@hx-aioa/protocol";
import { memSql } from "./sql";

const { BgmClient } = await import("../src/bgm/client");
const { BgmService } = await import("../src/bgm/service");
const { BgmStore } = await import("../src/bgm/store");
const { actPage } = await import("../src/bgm/view");
const { castOf } = await import("../src/bgm/model");
const { expectView } = await import("./expect-view");

const U = "u-owner";
const PAT = "pat-secret-123";
const NOW = Date.UTC(2026, 11, 23, 4);
const detail = { id: 7, name: "Sousou no Frieren", name_cn: "葬送的芙莉莲", summary: "勇者一行打倒魔王之后的故事。", eps: 28, images: { common: "https://lain.bgm.tv/pic/7.jpg" }, rating: { score: 9.1 } };
const ch = (id: number, name: string, relation: string, cv: string[]) => ({ id, name, relation, images: { medium: `https://lain.bgm.tv/pic/crt/${id}.jpg` }, actors: cv.map((n, i) => ({ id: id * 10 + i, name: n })) });
const CAST = [ch(2, "辛美尔", "配角", ["冈本信彦"]), ch(1, "芙莉莲", "主角", ["种崎敦美"]), ch(3, "费伦", "主角", ["市之濑加那"]), ch(4, "路人", "客串", []), { id: 0, name: "坏数据" }];

/** 假 bgm: 详情与角色公开; cast 切换有角色, 空数组, 500, 断网 (只断角色)。 */
function fakeBgm() {
  const state = { cast: "ok" as "ok" | "empty" | "fail" | "down" | "many", calls: 0 };
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const ok = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
    if (url.pathname === "/v0/subjects/7") return ok(detail);
    if (url.pathname === "/v0/subjects/7/characters") {
      state.calls++;
      if (state.cast === "down") throw new Error("ECONNRESET");
      if (state.cast === "fail") return new Response("{}", { status: 500 });
      if (state.cast === "empty") return ok([]);
      if (state.cast === "many") return ok(Array.from({ length: 15 }, (_, i) => ch(i + 1, `角色${i + 1}`, "配角", ["某声优"])));
      return ok(CAST);
    }
    const auth = new Headers(init?.headers).get("Authorization");
    if (auth !== `Bearer ${PAT}`) return new Response("{}", { status: 401 });
    if (url.pathname === "/v0/me") return ok({ username: "loli" });
    if (url.pathname === "/v0/users/loli/collections/7") return new Response("{}", { status: 404 });
    return new Response("{}", { status: 404 });
  };
  return { fetch: fetch as typeof globalThis.fetch, state };
}

async function setup(linked = false) {
  const bgm = fakeBgm();
  const clock = { now: NOW };
  const store = new BgmStore(memSql(), { link: "p_bgm_link", state: "p_bgm_state", cache: "p_bgm_cache", pending: "p_bgm_pending", want: "p_bgm_want", review: "p_bgm_review" });
  const svc = new BgmService(store, new BgmClient(bgm.fetch), { secret: "server-secret", app: null, now: () => clock.now });
  if (linked) await actPage(svc, U, "pat", { token: PAT });
  return { svc, bgm, clock };
}

const open = async (svc: InstanceType<typeof BgmService>): Promise<PluginView> => {
  const r: ViewReply | void = await actPage(svc, U, "detail", { subject: 7 });
  assert.ok(r && r.view);
  expectView(r.view, { slot: "space.panel" });
  return r.view;
};
const castSection = (v: PluginView) => {
  const s = v.nodes.find((n): n is Extract<ViewNode, { t: "section" }> => n.t === "section" && n.title === "角色与声优");
  assert.ok(s, "有角色与声优段");
  return s;
};
const wallOf = (v: PluginView) => {
  const s = castSection(v);
  assert.equal(s.fold, true, "详情里默认收起 (#2204)");
  const w = s.nodes.find((n) => n.t === "list");
  assert.ok(w && w.t === "list");
  return { items: w.rows };
};

test("bgm 角色: 解析丢掉坏数据, 主角在前 (同级保持 bgm 顺序), 声优名与头像", () => {
  const c = castOf(CAST);
  assert.deepEqual(c.map((x) => x.name), ["芙莉莲", "费伦", "辛美尔", "路人"]);
  assert.deepEqual(c[0], { id: 1, name: "芙莉莲", main: true, cv: ["种崎敦美"], img: "https://lain.bgm.tv/pic/crt/1.jpg", cvId: 10 });
  assert.deepEqual(c[3]!.cv, []);
  assert.deepEqual(castOf({ not: "array" }), []);
});

test("bgm 角色: 未连接也显示收起的角色与声优段, 一角色一行, 主角带角标, 次行是 CV, 有声优的行点开进声优页 (#967), 段在关联作品与返回按钮前", async () => {
  const { svc } = await setup(false);
  const v = await open(svc);
  const w = wallOf(v);
  assert.deepEqual(w.items[0], { id: "1", title: "芙莉莲", subtitle: "CV 种崎敦美", badges: [{ text: "主角", tone: "primary" }], actions: [{ call: "person", label: "种崎敦美", args: { person: 10, from: 7 } }], pin: true });
  assert.equal(castSection(v).summary, "4 个角色 · 主角 芙莉莲, 费伦");
  assert.equal(w.items[3]!.subtitle, undefined);
  assert.equal(w.items[3]!.actions, undefined, "没有声优的行不带动作");
  assert.equal(v.nodes.at(-1)!.t, "actions");
  const at = v.nodes.indexOf(castSection(v));
  const rel = v.nodes.findIndex((n) => n.t === "section" && n.title === "关联作品");
  assert.ok(at > 0 && at < v.nodes.length - 1 && rel > at, "角色段在关联作品与返回按钮之前");
});

test("bgm 角色: 已连接同样显示; 超过 12 个只列前 12 并写明总数; 角色按条目缓存不重复打 bgm", async () => {
  const { svc, bgm } = await setup(true);
  bgm.state.cast = "many";
  const v = await open(svc);
  assert.equal(wallOf(v).items.length, 12);
  assert.match(JSON.stringify(castSection(v)), /只列了前 12 个, 共 15 个角色/);
  await open(svc);
  assert.equal(bgm.state.calls, 1);
});

test("bgm 角色: 没有角色资料写明空; 接口报错只坏这一段, 详情照常, 给带条目的重试", async () => {
  const empty = await setup();
  empty.bgm.state.cast = "empty";
  assert.match(JSON.stringify(castSection(await open(empty.svc))), /bgm.tv 上还没有这部番的角色资料/);
  const bad = await setup();
  bad.bgm.state.cast = "fail";
  const v = await open(bad.svc);
  const s = JSON.stringify(castSection(v));
  assert.match(s, /读不到角色资料: bgm.tv 返回 500/);
  assert.match(s, /"call":"detail","label":"重试","args":\{"subject":7\}/);
  assert.match(JSON.stringify(v.nodes), /葬送的芙莉莲 · Sousou no Frieren/);
});

test("bgm 角色: 有旧数据时断网先显示上次的角色并提示", async () => {
  const { svc, bgm, clock } = await setup();
  await open(svc);
  bgm.state.cast = "down";
  clock.now = NOW + 2 * 24 * 3_600_000;
  const v = await open(svc);
  assert.match(JSON.stringify(castSection(v)), /先显示上次的角色资料/);
  assert.equal(wallOf(v).items.length, 4);
});
