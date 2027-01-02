import assert from "node:assert/strict";
import { test } from "node:test";
import { memSql } from "./sql";
import type { SenseSpec } from "@hx-aioa/protocol";
import type { PluginNotice } from "../src/plugins/sdk/notify";

const { METRO_PLUGIN } = await import("@hx-aioa/protocol");
const { shenzhen } = await import("../src/metro/network");
const { TimetableArrivals, withFallback } = await import("../src/metro/arrivals");
const { plan } = await import("../src/metro/router");
const { initial, step, whichSide } = await import("../src/metro/locate");
const { MetroService, nextAt } = await import("../src/metro/service");
const { MetroStore } = await import("../src/metro/store");
const { renderGlance, renderPage, actPage } = await import("../src/metro/view");
const { metroPlugin } = await import("../src/metro/plugin");
const { expectView } = await import("./expect-view");

const U = "u-owner";
// 2026-12-02 周三 08:00 (东八区)
const WED_8 = Date.UTC(2026, 11, 2, 0, 0);
const MIN = 60_000;
const net = shenzhen();
const at = (name: string) => net.station(name)!;

function fakeCtx() {
  const timers = new Map<string, number>();
  const notes: PluginNotice[] = [];
  const senses: (SenseSpec | null)[] = [];
  // pdata_sync 推给界面连接 (这里没有连接), 同时发内核事件: 记下事件即可核对推了几次
  const syncs: { plugin: string; coll: string; rev?: number }[] = [];
  const core = { users: { ownerId: () => U }, sockets: { clients: () => [] }, l2a: { publish: (_u: string, _ev: string, p: { plugin: string; coll: string }) => void syncs.push(p) } };
  const ctx = {
    core: () => core,
    id: METRO_PLUGIN,
    settings: () => ({}),
    table: (n: string) => `p_metro_${n}`,
    timers: { set: async (n: string, t: number) => void timers.set(n, t), clear: async (n: string) => void timers.delete(n) },
    notify: async (_u: string, n: PluginNotice) => void notes.push(n),
    sense: async (_u: string, spec: SenseSpec | null) => void senses.push(spec),
  };
  const store = new MetroStore(memSql(), { routes: "p_metro_routes", trip: "p_metro_trip", fix: "p_metro_fix", end: "p_metro_end" });
  return { svc: new MetroService(ctx as never, store), timers, notes, senses, syncs };
}

test("地铁: 线网能按站名找站, 写错给提示", () => {
  assert.equal(at("车公庙站").name, "车公庙");
  assert.equal(net.station("不存在站"), null);
  assert.ok(net.suggest("深圳北").includes("深圳北站"));
});

test("地铁: 算路有时刻, 起终点对, 沿途时刻递增", async () => {
  const p = await plan(net, new TimetableArrivals(net), at("车公庙"), at("深圳北站"), WED_8);
  assert.ok(p);
  assert.equal(p.plan.from, "车公庙");
  assert.equal(p.plan.to, "深圳北站");
  assert.ok(p.plan.arrive > p.plan.depart);
  assert.equal(net.stations[p.path[0]!]!.name, "车公庙");
  assert.equal(net.stations[p.path[p.path.length - 1]!]!.name, "深圳北站");
  for (let i = 1; i < p.times.length; i++) assert.ok(p.times[i]! >= p.times[i - 1]!);
});

test("地铁: 时刻表估算高峰等半个间隔, 末班后没车, 实时源出错退回时刻表", async () => {
  const tt = new TimetableArrivals(net);
  const node = net.nodesAt(at("车公庙").i)[0]!;
  const w = tt.expectedWait({ node, at: WED_8 });
  assert.ok(w !== null && w > 0 && w <= 5 * 60);
  const late = Date.UTC(2026, 11, 2, 17, 30); // 当地 01:30
  assert.deepEqual(await tt.next({ node, at: late }), []);
  const broken = { id: "live", live: true, expectedWait: () => null, next: async () => Promise.reject(new Error("坏了")) };
  const got = await withFallback(broken, tt).next({ node, at: WED_8 }, 1);
  assert.equal(got[0]!.confidence, "estimate");
});

test("地铁: 位置推断 附近 → 进站 → 车上 → 快到 → 到达", () => {
  const a = at("车公庙");
  const b = at("香蜜湖");
  const ctx = { path: [a, b], waitSec: 120 };
  let s = step(initial(0), { lat: a.lat!, lon: a.lon!, acc: 20 }, ctx, 0);
  assert.equal(s.phase, "near_origin");
  s = step(s, { acc: 500 }, ctx, 10_000);
  assert.equal(s.phase, "in_station");
  s = step(s, { motion: "vehicle" }, ctx, 60_000);
  assert.equal(s.phase, "riding");
  s = step(s, { lat: b.lat!, lon: b.lon!, acc: 30 }, ctx, 180_000);
  assert.equal(s.phase, "near_dest");
  s = step(s, { lat: b.lat!, lon: b.lon!, acc: 10, motion: "walk" }, ctx, 200_000);
  assert.equal(s.phase, "arrived");
});

test("地铁: 判断在 A 还是 B, 只是在附近也认", () => {
  const a = at("车公庙");
  const b = at("深圳北站");
  assert.equal(whichSide({ lat: b.lat! + 0.005, lon: b.lon! }, a, b), "b");
  assert.equal(whichSide({ lat: a.lat!, lon: a.lon! }, a, b), "a");
  assert.equal(whichSide({ lat: 30, lon: 120 }, a, b), null);
  assert.equal(whichSide(undefined, a, b), null);
});

test("地铁: 定时按当地时间排, 跳过不在 days 里的日子", () => {
  const fri9 = Date.UTC(2026, 11, 4, 1, 0); // 周五 09:00
  assert.equal(nextAt("07:50", "12345", fri9), Date.UTC(2026, 11, 6, 23, 50)); // 下周一 07:50
  assert.equal(nextAt("08:30", "12345", WED_8), Date.UTC(2026, 11, 2, 0, 30));
  assert.equal(nextAt("bad", "12345", WED_8), null);
});

test("地铁: 常用路线 校验, 定时, 在 B 附近反着走, 同一条消息更新到到达", async () => {
  const { svc, timers, notes } = fakeCtx();
  await assert.rejects(svc.addRoute(U, { a: "车公", b: "深圳北站" }, WED_8), /是不是: 车公庙/);
  const r = await svc.addRoute(U, { a: "车公庙", b: "深圳北站", at: "08:30" }, WED_8);
  assert.equal(timers.get(`metro:sched:${U}|${r.id}`), Date.UTC(2026, 11, 2, 0, 30));
  const b = at("深圳北站");
  await svc.report(U, { lat: b.lat!, lon: b.lon!, acc: 20, ts: WED_8 }, WED_8);
  const t = await svc.start(U, { route: r.id }, WED_8);
  assert.equal(t.plan.from, "深圳北站");
  assert.equal(notes.length, 1);
  await svc.report(U, { lat: b.lat!, lon: b.lon!, acc: 20 }, WED_8 + MIN);
  assert.equal(svc.trip(U)!.loc.phase, "near_origin");
  await svc.tick(U, t.plan.arrive + 10 * MIN);
  assert.equal(svc.trip(U), null);
  assert.ok(notes.length >= 3);
  assert.ok(notes.every((n) => n.key === notes[0]!.key));
  assert.match(notes[notes.length - 1]!.text, /已到达 车公庙/);
  // 实时通知 (#223): 进行中常驻带 "结束行程" 按钮, 阶段变了才响, 到达后不再常驻
  const first = notes[0]!;
  assert.equal(first.live?.ongoing, true);
  assert.equal(first.live?.silent, false);
  assert.ok(first.live!.progress!.max > 1);
  assert.deepEqual(first.actions?.map((a) => a.call), ["board", "stop"]);
  const last = notes[notes.length - 1]!;
  assert.equal(last.live?.ongoing, false);
  assert.equal(last.live?.progress?.value, last.live?.progress?.max);
  assert.deepEqual(last.actions, []);
});

test("地铁: 车上页的走法是时间线 (上车, 换乘, 到达), 下一站点亮; 老端降级成 rail", async () => {
  const { svc } = fakeCtx();
  const { downgradeView } = await import("@hx-aioa/protocol");
  await svc.start(U, { from: "罗湖", to: "机场" }, WED_8);
  const t = (await svc.board(U, WED_8 + MIN))!;
  const v = renderPage(svc, U, WED_8 + 2 * MIN);
  expectView(v, { slot: "space.panel" });
  const sec = v.nodes[0]!;
  assert.ok(sec.t === "section");
  const tl = sec.nodes.find((n) => n.t === "timeline");
  assert.ok(tl?.t === "timeline");
  assert.equal(tl.items.length, t.plan.legs.length + 1);
  assert.equal(tl.items[0]!.title, "罗湖 上车");
  assert.equal(tl.items.at(-1)!.title, "机场 到达");
  assert.ok(tl.items.every((x) => x.time.fmt === "clock"));
  assert.equal(tl.items.filter((x) => x.tone === "primary").length, 1);
  if (t.plan.legs.length > 1) assert.match(tl.items[1]!.title, /换乘$/);
  const old = downgradeView(v, new Set());
  assert.match(JSON.stringify(old), /"t":"rail"/);
  assert.doesNotMatch(JSON.stringify(old), /"t":"timeline"/);
});

test("地铁: 手动结束或换一趟时, 常驻通知改成已结束且不响", async () => {
  const { svc, notes } = fakeCtx();
  const t = await svc.start(U, { from: "车公庙", to: "深圳北站" }, WED_8);
  await svc.start(U, { from: "罗湖", to: "机场" }, WED_8 + MIN);
  const ended = notes.find((n) => n.title === "行程已结束")!;
  assert.equal(ended.key, `trip:${t.id}`);
  assert.deepEqual(ended.live, { ongoing: false, silent: true });
  await svc.stop(U);
  assert.equal(notes.filter((n) => n.title === "行程已结束").length, 2);
});

test("地铁: 插件页与总览卡片过界面检查, 动作能开始和结束行程", async (t) => {
  // 动作不带时间, 走 Date.now(): 钉在周三早上, 深夜跑也有车
  t.mock.timers.enable({ apis: ["Date"], now: WED_8 });
  const { svc } = fakeCtx();
  const r = await svc.addRoute(U, { a: "车公庙", b: "深圳北站", name: "上班" }, WED_8);
  expectView(renderPage(svc, U, WED_8), { slot: "space.panel" });
  expectView(renderGlance(svc, U, WED_8), { slot: "overview.card" });
  const reply = await actPage(svc, U, "start", { id: r.id });
  assert.match(reply!.toast!, /车公庙 → 深圳北站/);
  expectView(renderPage(svc, U), { slot: "space.panel" });
  expectView(renderGlance(svc, U), { slot: "overview.card" });
  await actPage(svc, U, "stop", {});
  assert.equal(svc.trip(U), null);
  assert.equal(metroPlugin.id, METRO_PLUGIN);
});

test("地铁: 常用路线起终点注册手机围栏 (换成 GPS 坐标), 围栏上报换回 GCJ 推进行程, 快捷方式挑最近一班", async () => {
  const { gcjToWgs, wgsToGcj } = await import("../src/metro/coord");
  const { senseFix } = await import("../src/metro/view");
  const { svc, senses } = fakeCtx();
  const a = at("车公庙");
  const r = await svc.addRoute(U, { a: "车公庙", b: "深圳北站", at: "08:10" }, WED_8);
  const spec = senses.at(-1)!;
  assert.deepEqual(spec.fences.map((f) => f.id).sort(), [a.id, at("深圳北站").id].sort());
  assert.equal(spec.call, "sense");
  const f = spec.fences.find((x) => x.id === a.id)!;
  const back = wgsToGcj(f.lat, f.lon);
  assert.ok(Math.abs(back[0] - a.lat!) < 1e-5 && Math.abs(back[1] - a.lon!) < 1e-5, "GCJ -> WGS -> GCJ 回到原处");
  assert.ok(Math.abs(f.lat - a.lat!) > 1e-3, "深圳一带两套坐标差几百米");
  const [wLat, wLon] = gcjToWgs(a.lat!, a.lon!);
  const fix = senseFix({ lat: wLat, lon: wLon, acc: 20, hpa: 1009.5, ts: WED_8, fence: a.id, enter: true });
  assert.ok(Math.abs(fix.lat! - a.lat!) < 1e-5);
  assert.equal(fix.pressure, 1009.5);
  const t = await svc.startAuto(U, WED_8);
  assert.equal(t.route, r.id);
  await actPage(svc, U, "sense", { lat: wLat, lon: wLon, acc: 20, ts: WED_8 + MIN });
  assert.equal(svc.trip(U)!.loc.phase, "near_origin");
  await svc.removeRoute(U, r.id);
  assert.equal(senses.at(-1), null, "没有路线就撤掉围栏");
  await assert.rejects(svc.startAuto(U, WED_8), /还没有常用路线/);
});

test("地铁: 出发前列 3 班 (含换乘与到达), 按步行时间算出门; 不按时刻假装上车, 错过就往后滚, 到点只响一次", async () => {
  const { svc, notes, timers } = fakeCtx();
  const r = await svc.addRoute(U, { a: "车公庙", b: "深圳北站", at: "08:00", wa: "10" }, WED_8 - 60 * MIN);
  const t = await svc.start(U, { route: r.id, why: "schedule" }, WED_8);
  assert.equal(t.loc.phase, "pending");
  assert.equal(t.alts!.length, 2);
  assert.equal(t.walk, 10 * MIN);
  const boards = [t.plan, ...t.alts!].map((p) => p.legs[0]!.board);
  assert.ok(boards[0]! >= WED_8 + 10 * MIN, "出门加走到站之后才能上车");
  for (let i = 1; i < boards.length; i++) assert.ok(boards[i]! > boards[i - 1]!);
  for (const p of [t.plan, ...t.alts!]) assert.ok(p.arrive > p.legs[0]!.board);
  const note = notes.at(-1)!;
  assert.match(note.title!, /^\d\d:\d\d 出门 · 车公庙 → 深圳北站$/);
  assert.equal(note.text.split("\n").filter((l) => /^[①②③] .*出门 · .*上车 · .*到$/.test(l)).length, 3);
  assert.doesNotMatch(note.text, /\*\*|^#|`/m, "通知是纯文本");
  assert.equal(note.live!.until, boards[0]! - 10 * MIN, "倒计时到出门");
  assert.equal(timers.get(`metro:tick:${U}`), boards[0]! - 10 * MIN);
  // 到出门时刻: 响一次 "该出门了", 同一班不再响
  const before = notes.length;
  await svc.tick(U, boards[0]! - 10 * MIN);
  assert.equal(notes.length, before + 1);
  assert.equal(notes.at(-1)!.live!.silent, false);
  await svc.tick(U, boards[0]! - 9 * MIN);
  assert.ok(notes.slice(before + 1).every((n) => n.live!.silent), "同一班只响一次");
  // 第一班开走了人还在家: 不当作上车, 往后滚到后面的班
  await svc.tick(U, boards[0]! + 1000);
  const rolled = svc.trip(U)!;
  assert.equal(rolled.loc.phase, "pending");
  assert.ok(rolled.plan.legs[0]!.board > boards[0]!);
  // 点 "已上车": 按现在上车重排, 进入车上
  const now = boards[0]! + 2 * MIN;
  const reply = await actPage(svc, U, "board", {});
  assert.match(reply!.toast!, /已上车/);
  const riding = svc.trip(U)!;
  assert.equal(riding.loc.phase, "riding");
  assert.equal(riding.alts, undefined);
  assert.ok(now > 0);
  // 出发前挂太久自动结束
  await svc.start(U, { route: r.id }, WED_8);
  await svc.tick(U, WED_8 + 91 * MIN);
  assert.equal(svc.trip(U), null);
});

test("地铁: 一条路线来回用 上一趟到了 B 下一趟从 B 回; 没有线索时定时过后四小时算回程; dir 可指定", async () => {
  const { svc } = fakeCtx();
  const r = await svc.addRoute(U, { a: "车公庙", b: "深圳北站", at: "08:30", wa: "8", wb: "5" }, WED_8 - 60 * MIN);
  assert.equal(svc.sideOf(U, r, WED_8), "a");
  // 下午六点半 (当地), 没有定位也没有上一趟: 按定时判断是回程
  const evening = Date.UTC(2026, 11, 2, 10, 30);
  assert.equal(svc.sideOf(U, r, evening), "b");
  // 早上去了深圳北站 (上车后到达), 晚上从深圳北站回, 走到站用 wb
  const t = await svc.start(U, { route: r.id }, WED_8);
  assert.equal(t.plan.from, "车公庙");
  await svc.board(U, t.plan.legs[0]!.board);
  await svc.tick(U, svc.trip(U)!.plan.arrive + 10 * MIN);
  assert.equal(svc.trip(U), null);
  const back = await svc.start(U, { route: r.id }, WED_8 + 4 * 60 * MIN);
  assert.equal(back.plan.from, "深圳北站");
  assert.equal(back.walk, 5 * MIN);
  const forced = await svc.start(U, { route: r.id, dir: "ab" }, WED_8 + 4 * 60 * MIN);
  assert.equal(forced.plan.from, "车公庙");
  // 步行时间可改
  assert.deepEqual([svc.editWalk(U, r.id, { wa: 12 }).wa, svc.store.route(U, r.id)!.wb], [12, 5]);
  assert.throws(() => svc.editWalk(U, r.id, { wa: -1 }), /步行时间/);
});

test("地铁: 插件页与总览卡片不定时拉 (#1189), 只带 refresh.data; 等车倒计时交给客户端走", async () => {
  const { svc } = fakeCtx();
  for (const v of [renderPage(svc, U, WED_8), renderGlance(svc, U, WED_8)]) assert.deepEqual(v.refresh, { data: true }, "空态也不拉");
  await svc.start(U, { from: "车公庙", to: "深圳北站" }, WED_8);
  for (const v of [renderPage(svc, U, WED_8), renderGlance(svc, U, WED_8)]) assert.deepEqual(v.refresh, { data: true });
  const rows = JSON.stringify(renderPage(svc, U, WED_8).nodes);
  assert.match(rows, /"fmt":"in"/);
  assert.doesNotMatch(rows, /分钟后/);
});

test("地铁: 路线与行程变了推 pdata_sync; 车上按闹钟逐站推进, 每次响都推一次并排下一站", async () => {
  const { svc, timers, syncs } = fakeCtx();
  const r = await svc.addRoute(U, { a: "车公庙", b: "深圳北站" }, WED_8);
  assert.equal(syncs.length, 1);
  assert.deepEqual({ ...syncs[0], rev: 0 }, { plugin: METRO_PLUGIN, coll: "trip", rev: 0 });
  await svc.start(U, { route: r.id, dir: "ab" }, WED_8);
  const t = (await svc.board(U, WED_8 + 5 * MIN))!;
  const n = syncs.length;
  const tick = `metro:tick:${U}`;
  const stops = t.times.slice(1).map((x) => x + t.shift).filter((x) => x > WED_8 + 5 * MIN + 1000);
  assert.equal(timers.get(tick), Math.min(stops[0]!, t.plan.arrive - 2 * MIN), "下一次闹钟是下一站 (或快到)");
  const at1 = timers.get(tick)!;
  await svc.onTimer(tick, at1);
  assert.ok(syncs.length > n, "闹钟响了推一次");
  assert.ok(timers.get(tick)! > at1, "排了下一次");
  await svc.stop(U);
  assert.equal(svc.trip(U), null);
  assert.ok(syncs.length > n + 1, "结束也推");
});

test("地铁共享 (#1192): 实时行程共享给成员, 成员的地铁页有 \"<名字> 的行程\"; 行程变了也推给成员; 共享面板只有一个资源", async () => {
  const { svc, syncs } = fakeCtx();
  const M = "u-member";
  const ctx = (svc as unknown as { ctx: Record<string, unknown> }).ctx;
  const core = (ctx.core as () => Record<string, unknown>)();
  core.users = { ownerId: () => U, get: (id: string) => (id === U ? { name: "heng", display: "衡" } : null) };
  ctx.shared = (uid: string, type: string) => (uid === M && type === "trip" ? [{ owner: U, rid: "live", role: "read" }] : []);
  ctx.members = (owner: string, type: string) => (owner === U && type === "trip" ? [{ uid: M, role: "read", state: "active" }, { uid: "u-pending", role: "read", state: "pending" }] : []);
  assert.match(JSON.stringify(renderPage(svc, M, WED_8).nodes), /衡 的行程.*现在没有进行中的行程/);
  const r = await svc.addRoute(U, { a: "车公庙", b: "深圳北站" }, WED_8);
  const before = syncs.length;
  await svc.start(U, { route: r.id }, WED_8);
  assert.ok(syncs.length - before >= 2, "所有者与已加入的成员各推一次, 待接受的不推");
  const page = JSON.stringify(renderPage(svc, M, WED_8).nodes);
  assert.match(page, /衡 的行程/);
  assert.match(page, /车公庙 → 深圳北站|深圳北站 → 车公庙/);
  assert.doesNotMatch(JSON.stringify(renderPage(svc, U, WED_8).nodes), /的行程/, "所有者自己的页不出共享段");
  const def = metroPlugin.shares!;
  assert.deepEqual(def.list(svc, U, "trip"), [{ rid: "live", title: "实时行程" }]);
  assert.equal(def.title(svc, U, "trip", "live"), "实时行程");
  assert.equal(def.title(svc, U, "trip", "x"), null);
});
