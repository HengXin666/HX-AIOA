import assert from "node:assert/strict";
import { timingSafeEqual } from "node:crypto";
import { test } from "node:test";
import { memSql } from "./sql";

// Workers 才有 timingSafeEqual, 测试里用 node 的补一个
const subtle = crypto.subtle as SubtleCrypto & { timingSafeEqual?: (a: ArrayBufferView, b: ArrayBufferView) => boolean };
subtle.timingSafeEqual ??= (a, b) => timingSafeEqual(a, b);

const { HxoaHub, hxoaPlugin } = await import("../src/hxoa/plugin");
const { HxoaService } = await import("../src/hxoa/service");
const { WatchCore } = await import("../src/hxoa/watch-core");
const { HxoaWatch } = await import("../src/hxoa/watch");
const { handleHxoaPush, pushSign } = await import("../src/hxoa/push");

type WatchItem = import("../src/hxoa/watch-core").WatchItem;
type Notice = { title?: string; text: string; key?: string };

const OWNER = "u-owner";
const TOKEN = "hxadm_abcdefgh12345678";
const SECRET = "ab".repeat(32);
const BASE = "https://h.example";
const T0 = Date.parse("2026-12-24T12:00:00Z");
const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();
const goTime = (ms: number) => iso(ms).replace("Z", "123456Z");

const agent = (now: number, over: Record<string, unknown> = {}) => ({
  id: "c3d4:impl",
  ws: "HX-AIOA",
  home: false,
  tok: "c3d4",
  label: "hark",
  agent: "impl",
  state: "working",
  plan: { steps: ["协议", "服务端", "界面"], done: 1, at: iso(T0 - 60 * MIN) },
  ops: 42,
  writes: 7,
  files: [],
  repos: [],
  started: iso(T0 - 60 * MIN),
  last: iso(now - 10_000),
  recent: [],
  spark: [],
  ...over,
});

// 假 hxoad: 活动按当前钟回; acts 数 /activity 次数
function net(now: { t: number }, st: { agents: (now: number) => unknown[]; acts: number }) {
  return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const path = new URL(String(input)).pathname.replace("/v1/admin", "");
    if (new Headers(init?.headers).get("Authorization") !== `Bearer ${TOKEN}`) return Response.json({ ok: false }, { status: 401 });
    if (path === "/hello") return Response.json({ ok: true, server: "hxoad/2.30.0", admin: "aioa", public_url: BASE });
    if (path === "/activity") {
      st.acts++;
      return Response.json({ now: iso(now.t), agents: st.agents(now.t) });
    }
    return Response.json({ ok: false, error: "not found" }, { status: 404 });
  }) as typeof fetch;
}

/** 同 HxoaWatcher 的 sync / alarm: 有接入才排闹钟, 闹钟到点跑一轮再续排。 */
function watcher(core: InstanceType<typeof WatchCore>, now: { t: number }) {
  const w = { alarm: null as number | null, alarms: 0, syncs: 0 };
  return {
    w,
    sync: (list: WatchItem[]) => {
      w.syncs++;
      core.sync(list);
      if (core.size && w.alarm === null) w.alarm = now.t + core.watch.nextIn();
      else if (!core.size && w.alarm !== null) w.alarm = null;
    },
    run: async () => {
      while (w.alarm !== null && w.alarm <= now.t) {
        w.alarms++;
        await core.tick(w.alarm);
        w.alarm = core.size ? w.alarm + core.watch.nextIn() : null;
      }
    },
  };
}

async function rig(agents: (now: number) => unknown[] = () => []) {
  const now = { t: T0 };
  const st = { agents, acts: 0 };
  const f = net(now, st);
  const env = { TOKEN_SECRET: "s3cret" } as never;
  const sql = memSql();
  const core = new WatchCore((c) => new HxoaService(env, undefined as never, c.u, f).activityAt(c.base, c.token));
  const wd = watcher(core, now);
  const ns = { idFromName: (n: string) => n, get: () => ({ sync: async (l: WatchItem[]) => wd.sync(l) }) };
  const envW = { TOKEN_SECRET: "s3cret", HXOA_WATCH: ns } as never;
  const notes: Notice[] = [];
  const ctx = {
    timers: { set: async () => undefined, clear: async () => undefined, get: async () => undefined },
    notify: async (_u: string, n: Notice) => void notes.push(n),
    core: () => ({ kernel: { isEnabled: () => true } }),
  } as never;
  const mk = () => new HxoaHub(envW, sql, OWNER, f, ctx, () => now.t);
  const box = { hub: mk() };
  const c = await box.hub.of(OWNER).add({ name: "家里", base: BASE, token: TOKEN });
  box.hub.push.save({ conn: c.id, u: OWNER, secret: await box.hub.of(OWNER).sealText(SECRET), url: `https://aioa.example/api/v1/hxoa/${c.id}/push`, state: "on", tried: T0, error: "" });
  box.hub.push.markOv(c.id, true);
  const fake = { l2a: { on: () => true, get: () => box.hub, publish: () => undefined }, sockets: { toAllClients: () => undefined, clients: () => [] }, users: { ownerId: () => OWNER } };
  let online = ["c3d4"];
  const beat = async (o: { online?: string[] } = {}) => {
    if (o.online) online = o.online;
    const raw = JSON.stringify({
      type: "heartbeat", at: goTime(now.t), server: "hxoad/2.30.0", public_url: BASE, reach: { last: { ok: true } },
      workspaces: [{ id: "a1b2", name: "HX-AIOA", tokens: 2, online: online.length, online_tokens: online }],
      activity: { agents: 0, working: 0, idle: 0, quiet: 0, lanes: [] },
    });
    const req = new Request(`https://aioa.example/api/v1/hxoa/${c.id}/push`, { method: "POST", body: raw, headers: { "X-Hxoa-Signature": await pushSign(SECRET, new TextEncoder().encode(raw)), "X-Hxoa-Event": "heartbeat" } });
    const res = await handleHxoaPush(fake as never, req, c.id, now.t);
    assert.deepEqual(await res.json(), { ok: true });
  };
  await box.hub.arm();
  return { box, mk, c, now, st, core, wd, notes, beat };
}

test("推送在线 (#1428): 一天 1,440 次心跳, 盯梢清单第一次心跳后就没这条接入, HxoaWatcher 一个闹钟都不响", async () => {
  const t = await rig();
  assert.equal(t.wd.w.syncs, 1);
  assert.equal(t.core.size, 1, "没心跳前照旧轮询");
  for (let i = 0; i < 1440; i++) {
    t.now.t += MIN;
    await t.beat();
    await t.wd.run();
    if (i === 0) assert.equal(t.core.size, 0, "第一次心跳后清单不含它");
  }
  assert.equal(t.core.size, 0);
  assert.equal(t.wd.w.alarm, null);
  assert.equal(t.wd.w.alarms, 0, "闹钟 0 次/天");
  assert.ok(t.wd.w.syncs <= 2, `同步 RPC ${t.wd.w.syncs} 次/天`);
  assert.ok(t.st.acts <= 1, `拉活动 ${t.st.acts} 次/天`);
  assert.equal(t.box.hub.mappings.flagged(`watch_park:${t.c.id}`), true);
});

test("推送断了 (#1428): 3 分钟没心跳, 半小时 cron 把接入放回清单, 轮询接着走", async () => {
  const t = await rig();
  for (let i = 0; i < 5; i++) (t.now.t += MIN, await t.beat());
  assert.equal(t.core.size, 0);
  t.now.t += 4 * MIN;
  await hxoaPlugin.cron!.halfHourly!(t.box.hub, undefined as never);
  assert.deepEqual(t.core.saved.list.map((x) => x.id), [t.c.id]);
  assert.equal(t.core.size, 1);
  assert.notEqual(t.wd.w.alarm, null, "闹钟排上");
  assert.equal(t.box.hub.mappings.flagged(`watch_park:${t.c.id}`), false, "标记清掉");
});

test("心跳驱动提醒 (#1428): 命令跨过 10 分钟只提醒一次; 心跳变了拉活动, 新计划提醒与轮询同键同文", async () => {
  const since = T0 + 30_000;
  let plan = { steps: ["协议", "服务端", "界面"], done: 1, at: iso(T0 - 60 * MIN) };
  const t = await rig((now) => [agent(now, { current: { op: "exec", target: "npm test", since: iso(since) }, plan })]);
  for (let i = 0; i < 30; i++) (t.now.t += MIN, await t.beat());
  const stuck = t.notes.filter((n) => /一条命令跑了/.test(n.title ?? ""));
  assert.equal(stuck.length, 1, JSON.stringify(t.notes));
  assert.match(stuck[0]!.title ?? "", /一条命令跑了 1[01] 分钟/);
  assert.equal(t.st.acts, 2, "首个心跳一次, 卡住时刻一次");
  assert.equal(t.notes.length, 1);
  // 定了新计划: 心跳内容跟着变
  t.now.t += MIN;
  plan = { steps: ["a", "b"], done: 0, at: iso(t.now.t - 20_000) };
  await t.beat({ online: [] });
  const got = t.notes.filter((n) => /定了新计划/.test(n.title ?? ""));
  assert.equal(got.length, 1);
  // 同一份活动走轮询那条路
  const polled: Notice[] = [];
  const w = new HxoaWatch({
    conns: () => [{ u: OWNER, id: t.c.id, name: "家里" }],
    enabled: () => true,
    activity: () => t.box.hub.of(OWNER).activity(t.c.id),
    notify: async (_u, n) => void polled.push(n),
    isDown: () => false,
    down: () => ({ since: 0, sent: false }),
    downSent: () => undefined,
    up: () => null,
  });
  await w.tick(t.now.t);
  assert.deepEqual(got[0], polled.find((n) => /定了新计划/.test(n.title ?? "")));
});

test("Hub 重启 (#1428): 标记还在, 3 分钟内还没心跳也不重同步; 过了 3 分钟没心跳放回轮询", async () => {
  const t = await rig();
  t.now.t += MIN;
  await t.beat();
  assert.equal(t.wd.w.syncs, 2);
  t.now.t += 10_000;
  t.box.hub = t.mk();
  await t.box.hub.arm(true);
  t.now.t += 2 * MIN;
  await t.box.hub.arm(true);
  assert.equal(t.wd.w.syncs, 2, "重启宽限内不重同步");
  t.now.t += MIN;
  await t.beat();
  assert.equal(t.wd.w.syncs, 2, "心跳接上也不重同步");
  t.now.t += 4 * MIN;
  await t.box.hub.arm(true);
  assert.equal(t.wd.w.syncs, 3);
  assert.equal(t.core.size, 1);
});
