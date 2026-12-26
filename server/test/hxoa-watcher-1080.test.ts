import assert from "node:assert/strict";
import { test } from "node:test";
import { memSql } from "./sql";

const { HxoaHub } = await import("../src/hxoa/plugin");
const { HxoaService } = await import("../src/hxoa/service");
const { WatchCore } = await import("../src/hxoa/watch-core");
const { WATCH_TIMER, WATCH_EVERY_MS } = await import("../src/hxoa/watch");

type WatchItem = import("../src/hxoa/watch-core").WatchItem;
type WatchOp = import("../src/hxoa/watch-core").WatchOp;

const OWNER = "u-owner";
const TOKEN = "hxadm_abcdefgh12345678";
const T0 = Date.parse("2026-12-23T12:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();

function net(mode: { v: "ok" | "down" }, now: { t: number }) {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const path = new URL(String(input)).pathname.replace("/v1/admin", "");
    if (new Headers(init?.headers).get("Authorization") !== `Bearer ${TOKEN}`) return Response.json({ ok: false, error: "x" }, { status: 401 });
    if (path === "/hello") return Response.json({ ok: true, server: "hxoad/2.30.0", admin: "aioa", public_url: "https://h.example" });
    if (mode.v === "down") return new Response("error code: 1033", { status: 530 });
    return Response.json({ now: iso(now.t), agents: [] });
  };
}

// Hub 一侧: 绑了 HXOA_WATCH 时只同步清单, 不再给自己排 30 秒闹钟
function rig() {
  const mode = { v: "ok" as "ok" | "down" };
  const now = { t: T0 };
  const synced: WatchItem[][] = [];
  const timers: string[] = [];
  const notes: { u: string; title?: string; retract?: boolean }[] = [];
  const ns = { idFromName: (n: string) => n, get: () => ({ sync: async (l: WatchItem[]) => void synced.push(l) }) };
  const env = { TOKEN_SECRET: "s3cret", HXOA_WATCH: ns } as never;
  const ctx = {
    timers: { set: async (n: string) => void timers.push(`set ${n}`), clear: async (n: string) => void timers.push(`clear ${n}`) },
    notify: async (u: string, n: { title?: string }) => void notes.push({ u, title: n.title }),
    core: () => ({ kernel: { isEnabled: () => true } }),
  } as never;
  const sql = memSql();
  const f = net(mode, now) as typeof fetch;
  const hub = new HxoaHub(env, sql, OWNER, f, ctx);
  // 断线提醒经 notice.emit (#1743): 这里只记 Hub 要发的那条
  hub.notice = async (u: string, n: { title?: string; retract?: boolean }) => void notes.push({ u, ...(n.title ? { title: n.title } : {}), ...(n.retract ? { retract: true } : {}) });
  const core = new WatchCore((c) => new HxoaService(env, undefined as never, c.u, f).activityAt(c.base, c.token));
  return { hub, core, synced, timers, notes, mode, now };
}

test("外包 (#1080): Hub 只把开着提醒的接入同步给 HxoaWatcher, 令牌仍是密文, 不再排 Hub 闹钟", async () => {
  const { hub, synced, timers } = rig();
  const c = await hub.of(OWNER).add({ name: "家里", base: "https://h.example", token: TOKEN });
  await hub.arm();
  assert.equal(synced.length, 1);
  assert.deepEqual(synced[0]!.map((x) => [x.u, x.id, x.name, x.base]), [[OWNER, c.id, "家里", "https://h.example"]]);
  assert.ok(!JSON.stringify(synced[0]).includes(TOKEN), "令牌不明文出 Hub");
  assert.deepEqual(timers, [`clear ${WATCH_TIMER}`]);
  // 上线前排下的最后一个 Hub 闹钟: 只再同步一次, 不续排
  await hub.fire();
  assert.equal(synced.length, 2);
  assert.ok(!timers.some((t) => t.startsWith("set")));
  hub.of(OWNER).setWatch(c.id, false);
  await hub.arm();
  assert.deepEqual(synced[2], []);
});

test("外包 (#1080): 空闲轮次不叫 Hub 也不写库; 断线满 10 分钟提醒, 恢复撤掉那条 (#1743), 断线状态经 Hub 落接入表", async () => {
  const { hub, core, synced, notes, mode, now } = rig();
  const c = await hub.of(OWNER).add({ name: "家里", base: "https://h.example", token: TOKEN });
  await hub.arm();
  assert.equal(core.sync(synced[0]!), true);
  assert.equal(core.sync(synced[0]!), false, "清单没变不写");
  const run = async (dt: number) => {
    now.t += dt;
    const r = await core.tick(now.t);
    await hub.applyWatch(r.ops);
    return r;
  };
  for (let i = 0; i < 4; i++) assert.deepEqual(await run(WATCH_EVERY_MS), { ops: [], save: false });
  mode.v = "down";
  const a = await run(WATCH_EVERY_MS);
  assert.deepEqual(a.ops.map((o: WatchOp) => o.t), ["down"]);
  assert.equal(a.save, true);
  assert.ok(hub.of(OWNER).conns()[0]!.down, "界面看得到断线");
  assert.deepEqual((await run(WATCH_EVERY_MS)).ops, [], "断开不到 10 分钟不提醒");
  const b = await run(WATCH_EVERY_MS);
  assert.deepEqual(b.ops.map((o: WatchOp) => o.t), ["sent", "notify"]);
  assert.match(notes[0]!.title ?? "", /连不上/);
  assert.deepEqual((await run(WATCH_EVERY_MS)).ops, [], "提醒过不再提醒");
  mode.v = "ok";
  const d = await run(WATCH_EVERY_MS);
  assert.deepEqual(d.ops.map((o: WatchOp) => o.t), ["up", "notify"]);
  assert.deepEqual(notes[1], { u: OWNER, retract: true }, "恢复撤掉断线那条, 不发 已恢复");
  assert.equal(hub.of(OWNER).conns()[0]!.down, undefined);
  // Hub 记着的断线状态 (外包前就断了) 接过来, 不重新计时
  hub.of(OWNER).markDown(c.id, T0);
  await hub.arm();
  core.sync(synced.at(-1)!);
  assert.deepEqual(core.saved.down[`${OWNER}:${c.id}`], { since: T0, sent: false });
});
