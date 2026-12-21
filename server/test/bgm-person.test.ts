import assert from "node:assert/strict";
import { test } from "node:test";
import { memSql } from "./sql";

const { BgmClient } = await import("../src/bgm/client");
const { BgmService } = await import("../src/bgm/service");
const { BgmStore } = await import("../src/bgm/store");
const { personAction, personOf, personView, worksOf } = await import("../src/bgm/person");
const { actPage } = await import("../src/bgm/view");
const { castPoster } = await import("../src/bgm/cast");
const { castOf } = await import("../src/bgm/model");
const { expectView } = await import("./expect-view");

// 声优页第一片 (#967): 有作品 / 无作品 / 未连接 / 接口报错 / 旧数据 / 点开进详情 / 返回
const U = "u-owner";
const PID = 7451;
const DAY = 24 * 3_600_000;
const PERSON = { id: PID, name: "種﨑敦美", type: 1, career: ["seiyu", "unknown"], gender: "female", birth_year: 1989, birth_mon: 9, birth_day: 27, summary: "日本女性声优。", images: { medium: "https://lain.bgm.tv/pic/crt/m/7451.jpg" }, infobox: [{ key: "简体中文名", value: "种崎敦美" }] };
const chr = (id: number, name: string, sid: number, stype: number, title: string, staff: string) => ({ id, name, type: 1, images: { medium: `https://lain.bgm.tv/pic/crt/m/${id}.jpg` }, subject_id: sid, subject_type: stype, subject_name: title, subject_name_cn: `${title}中`, staff });
const CHARS = [chr(1, "阿尼亚", 329906, 2, "SPY", "主角"), chr(2, "ポケモン", 900, 4, "Game", "配角"), chr(3, "芙莉莲", 400602, 2, "Frieren", "主角"), chr(4, "芙莉莲 (幼)", 400602, 2, "Frieren", "配角"), { bad: true }];

function fakeBgm() {
  const st = { mode: "ok" as "ok" | "none" | "fail" | "worksfail" | "many", calls: 0 };
  const ok = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
  const fetch = async (input: RequestInfo | URL): Promise<Response> => {
    const url = new URL(String(input));
    st.calls++;
    if (url.pathname === `/v0/persons/${PID}`) return st.mode === "fail" ? new Response("{}", { status: 502 }) : ok(PERSON);
    if (url.pathname === `/v0/persons/${PID}/characters`) {
      if (st.mode === "fail" || st.mode === "worksfail") return new Response("{}", { status: 502 });
      return ok(st.mode === "none" ? [] : st.mode === "many" ? Array.from({ length: 30 }, (_, k) => chr(100 + k, `角色${k}`, 1000 + k, 2, `Anime${k}`, "配角")) : CHARS);
    }
    if (url.pathname.startsWith("/v0/subjects/")) return url.pathname.endsWith("/subjects") ? ok([]) : ok({ id: 400602, name: "Frieren", name_cn: "葬送的芙莉莲", eps: 28 });
    if (url.pathname === "/calendar") return ok([]);
    return new Response("{}", { status: 404 });
  };
  return { fetch: fetch as typeof globalThis.fetch, st };
}

function setup() {
  const bgm = fakeBgm();
  let now = Date.UTC(2026, 11, 21, 23);
  const store = new BgmStore(memSql(), { link: "p_bgm_link", state: "p_bgm_state", cache: "p_bgm_cache", pending: "p_bgm_pending", want: "p_bgm_want", review: "p_bgm_review" });
  const svc = new BgmService(store, new BgmClient(bgm.fetch), { secret: "server-secret", app: null, now: () => now });
  return { svc, bgm, tick: (ms: number) => (now += ms), now: () => now };
}
const json = (v: unknown) => JSON.stringify(v);

test("声优回包: 资料白名单读 (中文名, 性别, 生日, 职业); 配音按作品合并, 先动画, 坏条目丢掉", () => {
  assert.deepEqual(personOf(PERSON), { id: PID, name: "種﨑敦美", nameCn: "种崎敦美", career: ["声优"], summary: "日本女性声优。", photo: "https://lain.bgm.tv/pic/crt/m/7451.jpg", gender: "女", birth: "1989-09-27" });
  assert.equal(personOf({}), null);
  const w = worksOf(CHARS);
  assert.deepEqual(w.map((x) => `${x.subject}:${x.roles.join("+")}:${x.lead}`), ["329906:阿尼亚:true", "400602:芙莉莲+芙莉莲 (幼):true", "900:ポケモン:false"]);
  assert.deepEqual(worksOf({}), []);
});

test("声优页: 角色段的动作打开, 顶部资料, 配音作品海报卡点开进详情, 返回回原作品; 未连接也能看", async () => {
  const { svc } = setup();
  assert.deepEqual(personAction(PID, "种崎敦美", 400602), { call: "person", label: "种崎敦美", args: { person: PID, from: 400602 } });
  const r = await actPage(svc, U, "person", { person: PID, from: 400602 });
  assert.ok(r && r.view);
  expectView(r.view, { slot: "space.panel" });
  const v = json(r.view.nodes);
  assert.match(v, /"title":"种崎敦美 · 種﨑敦美"/);
  assert.match(v, /"label":"性别","value":"女".*"label":"生日","value":"1989-09-27".*"label":"职业","value":"声优"/);
  assert.match(v, /"title":"配音作品".*"count":"3 部"/);
  assert.match(v, /\{"id":"400602","title":"Frieren中","action":\{"call":"detail","label":"看详情","args":\{"subject":400602\}\},"cover":"https:\/\/lain.bgm.tv\/pic\/crt\/m\/3.jpg","sub":"配 芙莉莲, 芙莉莲 \(幼\)","badge":\{"text":"主角","tone":"primary"\}\}/);
  assert.match(v, /"call":"detail","label":"返回作品详情","args":\{"subject":400602\}/);
  const d = await actPage(svc, U, "detail", { subject: 400602 });
  assert.match(json(d?.view?.nodes), /葬送的芙莉莲/);
  const home = await personView(svc, PID);
  assert.match(json(home.nodes), /"call":"home","label":"返回番剧记录"/);
  await assert.rejects(actPage(svc, U, "person", { person: "x" }), /缺少人物/);
});

test("声优页: 没有配音作品说清; 多于 24 部只给 24 张并说还有几部", async () => {
  const { svc, bgm } = setup();
  bgm.st.mode = "none";
  assert.match(json((await personView(svc, PID)).nodes), /"count":"0 部".*bgm.tv 上还没有这位的配音作品/);
  const b = setup();
  b.bgm.st.mode = "many";
  const v = json((await personView(b.svc, PID)).nodes);
  assert.match(v, /"count":"30 部"/);
  assert.match(v, /还有 6 部在 bgm.tv/);
});

test("声优页: 一天内不重复打 bgm; 过期后取不到先给旧的并提示", async () => {
  const { svc, bgm, tick, now } = setup();
  await personView(svc, PID, undefined, now());
  await personView(svc, PID, undefined, now());
  assert.equal(bgm.st.calls, 2);
  tick(DAY + 1);
  bgm.st.mode = "fail";
  const v = json((await personView(svc, PID, undefined, now())).nodes);
  assert.match(v, /bgm.tv 暂时连不上, 先显示上次的资料/);
  assert.match(v, /种崎敦美/);
});

test("声优页: 资料取不到整页错误条带重试; 只有作品取不到时资料照常, 作品段提示", async () => {
  const { svc, bgm } = setup();
  bgm.st.mode = "fail";
  const v = json((await personView(svc, PID, 400602)).nodes);
  assert.match(v, /读不到这位的资料: bgm.tv 返回 502/);
  assert.match(v, /"call":"person","label":"重试","args":\{"person":7451,"from":400602\}/);
  const b = setup();
  b.bgm.st.mode = "worksfail";
  const w = json((await personView(b.svc, PID)).nodes);
  assert.match(w, /种崎敦美.*配音作品暂时取不到: bgm.tv 返回 502/);
});

test("声优页入口: 角色段的卡带第一位声优的 personAction, 点开就是这位的声优页, 返回回原作品", async () => {
  const { svc } = setup();
  const [c] = castOf([{ id: 3, name: "芙莉莲", relation: "主角", images: { medium: "https://lain.bgm.tv/pic/crt/m/3.jpg" }, actors: [{ id: PID, name: "種﨑敦美" }, { id: 9, name: "另一位" }] }]);
  assert.ok(c);
  const p = castPoster(c, 400602);
  assert.deepEqual(p.action, { call: "person", label: "種﨑敦美", args: { person: PID, from: 400602 } });
  const r = await actPage(svc, U, p.action.call, p.action.args ?? {});
  assert.match(json(r?.view?.nodes), /"title":"种崎敦美 · 種﨑敦美".*"label":"返回作品详情","args":\{"subject":400602\}/);
  assert.equal(castPoster(castOf([{ id: 4, name: "路人", actors: [] }])[0]!, 400602).action, undefined);
});
