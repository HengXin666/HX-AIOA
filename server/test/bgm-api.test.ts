import assert from "node:assert/strict";
import { test } from "node:test";
import { memSql } from "./sql";

const { PATH_BGM_COLLECT, PATH_BGM_EPISODES, PATH_BGM_PROGRESS, PATH_BGM_SUBJECT, PATH_BGM_TODAY } = await import("@hx-aioa/protocol");
const { BgmClient } = await import("../src/bgm/client");
const { BgmEpisodes } = await import("../src/bgm/episodes");
const { BgmService } = await import("../src/bgm/service");
const { BgmStore } = await import("../src/bgm/store");
const { bgmPlugin } = await import("../src/bgm/plugin");
const { weekdayCn } = await import("../src/bgm/browse");
const { TTL } = await import("../src/bgm/constants");
const manifest = (await import("../../plugins/hengxin666.bgm/plugin.json", { with: { type: "json" } })).default;

// 插件自带前端的数据接口 (#2624): 经插件登记的路由调, 假 bgm 记下写请求, 假 core 记下 pdata_sync
const U = "u-owner";
const PAT = "pat-secret-123";
const NOW = Date.UTC(2026, 11, 21, 4);
const SID = 400602;
const EPS = 6;
const epId = (i: number) => 9000 + i;
// 东八区今天 2026-12-21: 第 5, 6 集还没播
const airOf = (i: number) => `2026-12-${String(8 + i * 3).padStart(2, "0")}`;

function fakeBgm() {
  const st = { down: false, watched: new Set([1, 2]), type: 3, patches: [] as number[][], puts: [] as { id: number; type: number }[], collects: [] as number[] };
  const ok = (v: unknown) => new Response(JSON.stringify(v), { status: 200 });
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    if (st.down) throw new Error("ECONNRESET");
    if (url.pathname === "/calendar") return ok([{ weekday: { id: weekdayCn(NOW) }, items: [{ id: SID, name: "Frieren", name_cn: "芙莉莲" }, { id: 7, name: "other" }] }]);
    if (url.pathname === `/v0/subjects/${SID}`) return ok({ id: SID, name: "Frieren", name_cn: "芙莉莲", eps: EPS, summary: "勇者一行", rating: { score: 9.1, rank: 3, total: 100 } });
    if (new Headers(init?.headers).get("Authorization") !== `Bearer ${PAT}`) return new Response("{}", { status: 401 });
    if (url.pathname === "/v0/me") return ok({ username: "loli" });
    if (url.pathname === `/v0/users/loli/collections/${SID}`) return ok({ subject_id: SID, type: st.type, ep_status: st.watched.size, rate: 8, comment: "", tags: [] });
    if (url.pathname === "/v0/users/loli/collections") return ok({ total: 1, data: [{ subject: { id: SID, name: "Frieren", name_cn: "芙莉莲", eps: EPS }, type: 3, ep_status: st.watched.size, rate: 8, updated_at: "2026-12-01" }] });
    if (url.pathname === `/v0/users/-/collections/${SID}` && init?.method === "POST") {
      st.type = (JSON.parse(String(init.body)) as { type: number }).type;
      st.collects.push(st.type);
      return new Response(null, { status: 204 });
    }
    if (url.pathname === `/v0/users/-/collections/${SID}/episodes`) {
      if (init?.method === "PATCH") {
        const ids = (JSON.parse(String(init.body)) as { episode_id: number[] }).episode_id;
        st.patches.push(ids);
        for (const id of ids) st.watched.add(id - 9000);
        return new Response(null, { status: 204 });
      }
      const data = Array.from({ length: EPS }, (_, k) => k + 1).map((i) => ({ episode: { id: epId(i), type: 0, sort: i, name: `ep${i}`, name_cn: `第${i}话`, airdate: airOf(i) }, type: st.watched.has(i) ? 2 : 0 }));
      return ok({ total: data.length, data });
    }
    const one = /^\/v0\/users\/-\/collections\/-\/episodes\/(\d+)$/.exec(url.pathname);
    if (one && init?.method === "PUT") {
      const type = (JSON.parse(String(init.body)) as { type: number }).type;
      st.puts.push({ id: Number(one[1]), type });
      if (type === 2) st.watched.add(Number(one[1]) - 9000);
      else st.watched.delete(Number(one[1]) - 9000);
      return new Response(null, { status: 204 });
    }
    return new Response("{}", { status: 404 });
  };
  return { fetch: fetch as typeof globalThis.fetch, st };
}

async function setup(link = true) {
  const bgm = fakeBgm();
  const sql = memSql();
  const clock = { now: NOW };
  const store = new BgmStore(sql, { link: "p_bgm_link", state: "p_bgm_state", cache: "p_bgm_cache", pending: "p_bgm_pending", want: "p_bgm_want", review: "p_bgm_review" });
  const svc = new BgmService(store, new BgmClient(bgm.fetch), { secret: "server-secret", app: null, now: () => clock.now });
  svc.eps = new BgmEpisodes(sql, "p_bgm_eps", svc, () => clock.now);
  if (link) await svc.putPat(U, PAT);
  const pushed: string[] = [];
  const core = { sockets: { clients: () => [] }, users: { ownerId: () => U }, l2a: { get: () => svc, publish: (uid: string) => void pushed.push(uid) } };
  const routes = bgmPlugin.routes!({ core: () => core } as never);
  /** 像网关一样按方法与路径找插件路由并调。 */
  const call = async (method: string, path: string, body?: unknown) => {
    const url = new URL(`https://aioa.example${path}`);
    const r = routes.find((x) => x.method === method && x.re.test(url.pathname));
    assert.ok(r, `${method} ${path} 没有登记`);
    const m = r.re.exec(url.pathname)!;
    const req = new Request(url, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { "content-type": "application/json" } }) });
    try {
      const res = await r.handler({ req, url, params: m.slice(1), who: { owner: true }, core } as never);
      return { status: res.status, body: (await res.json()) as any };
    } catch (e) {
      const f = e as { status?: number; code?: string };
      if (!f.status) throw e;
      return { status: f.status, body: { code: f.code } as any };
    }
  };
  return { svc, bgm, clock, pushed, call };
}

const subjectPath = (id: number | string) => PATH_BGM_SUBJECT.replace("{id}", String(id));

test("bgm 接口: 详情一次给全, 章节带名字, 第几集, 已播; 本地待写叠上", async () => {
  const { call, svc } = await setup();
  const r = await call("GET", subjectPath(SID));
  assert.equal(r.status, 200);
  const d = r.body.data;
  assert.equal(r.body.stale, undefined);
  assert.equal(d.subject.id, SID);
  assert.equal(d.subject.nameCn, "芙莉莲");
  assert.deepEqual(d.mine && { type: d.mine.type, ep: d.mine.ep }, { type: 3, ep: 2 });
  assert.equal(d.episodes.length, EPS);
  assert.deepEqual(d.episodes[0], { ep: 1, sort: 1, name: "ep1", nameCn: "第1话", airdate: airOf(1), done: true, aired: true });
  assert.deepEqual(d.episodes.map((e: { aired: boolean }) => e.aired), [true, true, true, true, false, false]);
  svc.store.putPending(U, { subject: SID, ep: 4, at: NOW, error: "bgm 502" });
  const again = (await call("GET", subjectPath(SID))).body.data;
  assert.equal(again.mine.ep, 4, "进度待写叠到我的收藏");
  assert.deepEqual(again.episodes.map((e: { done: boolean }) => e.done), [true, true, true, true, false, false]);
  assert.equal((await call("GET", subjectPath("x"))).status, 400);
});

test("bgm 接口: 没连接只给条目, 我的收藏 null, 章节空", async () => {
  const { call } = await setup(false);
  const d = (await call("GET", subjectPath(SID))).body.data;
  assert.equal(d.subject.id, SID);
  assert.equal(d.mine, null);
  assert.deepEqual(d.episodes, []);
  assert.equal((await call("GET", PATH_BGM_TODAY)).body.code, "bgm_unlinked");
});

test("bgm 接口: bgm 连不上时详情与今日更新回旧数据并标 stale", async () => {
  const { call, bgm, clock } = await setup();
  await call("GET", subjectPath(SID));
  await call("GET", PATH_BGM_TODAY);
  bgm.st.down = true;
  clock.now = NOW + TTL.collections + 1;
  // 条目 1 天还新鲜, 我的收藏与章节 5 分钟过期: 有一份是旧的整份标旧
  const d = await call("GET", subjectPath(SID));
  assert.equal(d.status, 200);
  assert.equal(d.body.stale, true);
  assert.match(d.body.error, /ECONNRESET|连不上|网络/);
  assert.equal(d.body.data.episodes.length, EPS);
  assert.equal(d.body.at, NOW);
  const t = await call("GET", PATH_BGM_TODAY);
  assert.equal(t.body.stale, true);
  assert.equal(t.body.data[0].subject.id, SID);
});

test("bgm 接口: 今日更新是在看里今天放送的, 进度叠本地待写", async () => {
  const { call, svc } = await setup();
  svc.store.putPending(U, { subject: SID, ep: 3, at: NOW, error: "" });
  const r = await call("GET", PATH_BGM_TODAY);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.data.map((c: { subject: { id: number }; ep: number }) => [c.subject.id, c.ep]), [[SID, 3]]);
});

test("bgm 接口: 改收藏状态写回 bgm, 回我的收藏, 推 pdata_sync", async () => {
  const { call, bgm, pushed } = await setup();
  const r = await call("POST", PATH_BGM_COLLECT, { subject: SID, type: 2 });
  assert.equal(r.status, 200);
  assert.equal(r.body.data.type, 2);
  assert.equal(r.body.error, undefined);
  assert.deepEqual(bgm.st.collects, [2]);
  assert.deepEqual(pushed, [U], "写完推一次");
  assert.equal((await call("POST", PATH_BGM_COLLECT, { subject: SID, type: 9 })).status, 400);
  assert.equal((await call("POST", PATH_BGM_COLLECT, { type: 1 })).status, 400);
  assert.equal(pushed.length, 1, "坏请求不推");
});

test("bgm 接口: 看到第 n 集前面一次标满, 往回设把之后的标回没看, 0 清空; 每次都推", async () => {
  const { call, bgm, pushed } = await setup();
  const up = await call("POST", PATH_BGM_EPISODES, { subject: SID, upto: 4 });
  assert.deepEqual(up.body, { subject: SID, ep: 4, synced: true });
  assert.deepEqual(bgm.st.patches, [[epId(3), epId(4)]]);
  assert.deepEqual([...bgm.st.watched].sort(), [1, 2, 3, 4]);
  const back = await call("POST", PATH_BGM_EPISODES, { subject: SID, upto: 2 });
  assert.equal(back.body.synced, true);
  assert.deepEqual(bgm.st.puts, [{ id: epId(3), type: 0 }, { id: epId(4), type: 0 }]);
  assert.deepEqual([...bgm.st.watched].sort(), [1, 2]);
  const clear = await call("POST", PATH_BGM_EPISODES, { subject: SID, upto: 0 });
  assert.deepEqual(clear.body, { subject: SID, ep: 0, synced: true });
  assert.equal(bgm.st.watched.size, 0);
  const d = (await call("GET", subjectPath(SID))).body.data;
  assert.ok(d.episodes.every((e: { done: boolean }) => !e.done), "章节缓存就地改了, 不用等 bgm");
  assert.equal(pushed.length, 3);
  assert.equal((await call("POST", PATH_BGM_EPISODES, { subject: SID, upto: EPS + 1 })).status, 400);
  assert.equal((await call("POST", PATH_BGM_EPISODES, { subject: SID, upto: -1 })).status, 400);
  assert.equal(pushed.length, 3);
});

test("bgm 接口: 写不上先记本地回 synced false, 照样推; 没连接报 bgm_unlinked", async () => {
  const { call, bgm, pushed, svc } = await setup();
  await call("GET", subjectPath(SID));
  bgm.st.down = true;
  const r = await call("POST", PATH_BGM_EPISODES, { subject: SID, upto: 3 });
  assert.equal(r.body.synced, false);
  assert.equal(svc.store.pending(U)[0]?.ep, 3);
  assert.deepEqual(pushed, [U]);
  const p = await call("POST", PATH_BGM_PROGRESS, { subject: SID, ep: 5 });
  assert.equal(p.body.synced, false);
  assert.equal(pushed.length, 2, "进度写入也当场推");
  const off = await setup(false);
  assert.equal((await off.call("POST", PATH_BGM_COLLECT, { subject: SID, type: 1 })).body.code, "bgm_unlinked");
  assert.equal((await off.call("POST", PATH_BGM_EPISODES, { subject: SID, upto: 1 })).body.code, "bgm_unlinked");
});

test("bgm 接口: 清单动作的 call.path 都在 /api/v1/bgm/ 下且命中插件路由", () => {
  const routes = bgmPlugin.routes!({ core: () => ({}) } as never);
  const paths = [PATH_BGM_SUBJECT, PATH_BGM_COLLECT, PATH_BGM_EPISODES, PATH_BGM_TODAY];
  const acts = manifest.contributes.actions;
  for (const p of paths) assert.ok(acts.some((a) => a.call?.path === p), `清单缺 ${p}`);
  for (const a of acts) {
    assert.ok(a.call.path.startsWith("/api/v1/bgm/"), a.id);
    const path = a.call.path.replace(/\{[^}]+\}/g, "1");
    assert.ok(routes.some((r) => r.method === a.call.method && r.re.test(path)), `${a.id} 没有路由`);
  }
});
