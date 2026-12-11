import assert from "node:assert/strict";
import { test } from "node:test";
import { memSql } from "./sql";

const { HXOA_ACTIVITY_MOUNT, HXOA_ACTIVITY_OLD, parseHxoaActivity, hxoaAgentName } = await import("@hx-aioa/protocol");
const { HxoaHub } = await import("../src/hxoa/plugin");
const { HxoaDown } = await import("../src/hxoa/service");
const { renderActivity, sparkSum } = await import("../src/hxoa/activity-view");
const { HxoaWatch, scanActivity, ckptKind, DOWN_AFTER_MS, WATCH_EVERY_MS } = await import("../src/hxoa/watch");
const { expectView } = await import("./expect-view");
const { ApiFail } = await import("../src/http");

type Activity = Exclude<ReturnType<typeof parseHxoaActivity>, string>;
type Notice = { title?: string; text: string; key?: string; open?: unknown };

const env = { TOKEN_SECRET: "s3cret" } as never;
const OWNER = "u-owner";
const TOKEN = "hxadm_abcdefgh12345678";
const T0 = Date.parse("2026-12-05T14:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();
const MIN = 60_000;

const agent = (over: Record<string, unknown> = {}) => ({
  id: "c3d4:impl",
  ws: "HX-AIOA",
  home: false,
  tok: "c3d4",
  label: "hark",
  agent: "impl",
  state: "working",
  current: { op: "exec", target: "npm test", since: iso(T0 - 2 * MIN) },
  plan: { steps: ["协议", "服务端", "界面"], done: 1, at: iso(T0 - 20 * MIN) },
  ckpt: { phase: "impl", decision: "协议写完", at: iso(T0 - 5 * MIN) },
  ops: 42,
  writes: 7,
  files: ["protocol/src/v1/plugin-hxoa-activity.ts", "server/src/hxoa/watch.ts"],
  repos: ["apps/HX-AIOA"],
  started: iso(T0 - 30 * MIN),
  last: iso(T0 - 10_000),
  recent: [
    { at: iso(T0 - 10_000), op: "exec", target: "npm test", dur: 1200, ok: false },
    { at: iso(T0 - 60_000), op: "write", target: "server/src/hxoa/watch.ts" },
  ],
  spark: Array.from({ length: 30 }, (_, i) => i % 4),
  ...over,
});
const activity = (agents: unknown[], now = T0) => ({ now: iso(now), agents });
const parsed = (raw: unknown): Activity => {
  const a = parseHxoaActivity(raw);
  if (typeof a === "string") assert.fail(a);
  return a;
};

test("活动校验: 合契约的原样通过, 列表按上限截断, 缺字段或类型不对时指明字段", () => {
  const a = parsed(activity([agent({ recent: Array.from({ length: 60 }, () => ({ at: iso(T0), op: "read", target: "x" })), spark: Array.from({ length: 45 }, () => 1), plan: { steps: ["a"], done: 5, at: iso(T0) } })]));
  assert.equal(a.agents[0]!.recent.length, 40);
  assert.equal(a.agents[0]!.spark.length, 30);
  assert.equal(a.agents[0]!.plan!.done, 1, "done 不超过步数");
  assert.equal(hxoaAgentName(a.agents[0]!), "hark/impl");
  assert.equal(hxoaAgentName({ label: "hark", agent: "" }), "hark");
  assert.equal(parsed(activity([agent({ current: undefined, plan: undefined, ckpt: undefined })])).agents[0]!.current, undefined);
  assert.match(parseHxoaActivity({ agents: [] }) as string, /^now/);
  assert.match(parseHxoaActivity(activity([agent({ state: "busy" })])) as string, /agents\[0\]\.state/);
  assert.match(parseHxoaActivity(activity([agent({ current: { op: "exec", target: "x" } })])) as string, /agents\[0\]\.current/);
  assert.match(parseHxoaActivity(activity([agent({ recent: [{ at: "昨天", op: "x", target: "y" }] })])) as string, /recent\[0\]/);
  assert.match(parseHxoaActivity(activity([agent({ files: [1] })])) as string, /files/);
});

test("活动校验 (hxoad 2.14.5): 留下 ckpts, fails, attention, last_err 与 recent.id; 老 hxoad 不给也能解析", () => {
  const failed = { kind: "exec_failed", at: iso(T0 - 10_000), text: "npm test" };
  const a = parsed(
    activity([
      agent({
        ckpts: 3,
        fails: 2,
        attention: [failed, { kind: "future_kind", at: iso(T0), text: "新版的原因" }, { kind: "stalled", at: iso(T0 - MIN), text: "界面" }],
        last_err: { kind: "gate_failed", at: iso(T0 - 2 * MIN), text: "lint, test" },
        recent: [{ id: 41, at: iso(T0 - 10_000), op: "exec", target: "npm test", dur: 1200, ok: false }],
      }),
    ]),
  ).agents[0]!;
  assert.equal(a.ckpts, 3);
  assert.equal(a.fails, 2);
  assert.deepEqual(a.attention, [failed, { kind: "stalled", at: iso(T0 - MIN), text: "界面" }], "认不出的 kind 丢掉, 不让整份作废");
  assert.deepEqual(a.last_err, { kind: "gate_failed", at: iso(T0 - 2 * MIN), text: "lint, test" });
  assert.equal(a.recent[0]!.id, 41);
  const old = parsed(activity([agent()])).agents[0]!;
  assert.deepEqual([old.ckpts, old.fails, old.attention, old.last_err, old.recent[0]!.id], [0, 0, [], undefined, undefined]);
  assert.deepEqual(parsed(activity([agent({ attention: null, last_err: { kind: "future_kind", at: iso(T0), text: "x" } })])).agents[0]!.attention, []);
  assert.equal(parsed(activity([agent({ last_err: { kind: "future_kind", at: iso(T0), text: "x" } })])).agents[0]!.last_err, undefined);
  assert.match(parseHxoaActivity(activity([agent({ ckpts: -1 })])) as string, /agents\[0\]\.ckpts/);
  assert.match(parseHxoaActivity(activity([agent({ fails: "2" })])) as string, /agents\[0\]\.fails/);
  assert.match(parseHxoaActivity(activity([agent({ attention: "x" })])) as string, /agents\[0\]\.attention/);
  assert.match(parseHxoaActivity(activity([agent({ attention: [{ kind: "denied", at: "昨天", text: "a.go" }] })])) as string, /attention\[0\]/);
  assert.match(parseHxoaActivity(activity([agent({ last_err: { kind: "denied", text: "a.go" } })])) as string, /last_err/);
  assert.match(parseHxoaActivity(activity([agent({ recent: [{ id: "a", at: iso(T0), op: "read", target: "x" }] })])) as string, /recent\[0\]/);
});

test("触发规则: 新计划, 验证与交付检查点, 命令跨过 10 分钟; 窗口外与其他阶段不提醒", () => {
  assert.equal(ckptKind("verify"), "verify");
  assert.equal(ckptKind("端到端验证"), "verify");
  assert.equal(ckptKind("ship"), "ship");
  assert.equal(ckptKind("open-pr"), "ship");
  assert.equal(ckptKind("prepare"), null, "pr 要是单独的词");
  assert.equal(ckptKind("impl"), null);
  const lo = T0 - WATCH_EVERY_MS;
  const fresh = parsed(activity([agent({ plan: { steps: ["a", "b"], done: 0, at: iso(T0 - 5000) }, ckpt: { phase: "verify", decision: "npm test 通过", result: "ok", at: iso(T0 - 1000) }, current: { op: "exec", target: "go test ./...", since: iso(T0 - 10 * MIN - 10_000) } })]));
  const ev = scanActivity(fresh, lo);
  assert.deepEqual(ev.map((e) => e.kind).sort(), ["plan", "stuck", "verify"]);
  assert.match(ev.find((e) => e.kind === "stuck")!.title, /10 分钟/);
  assert.deepEqual(scanActivity(parsed(activity([agent()])), lo), [], "旧计划, impl 检查点, 刚开始的命令都不提醒");
  const long = parsed(activity([agent({ current: { op: "exec", target: "x", since: iso(T0 - 30 * MIN) } })]));
  assert.deepEqual(scanActivity(long, lo), [], "早就跨过 10 分钟的命令这一轮不再提醒");
});

/** 假的提醒依赖: 活动, 断线状态都在内存里, 记下发出的提醒。 */
function rig() {
  const sent: Notice[] = [];
  const state: { act: unknown; err: unknown; down: { since: number; sent: boolean } | null } = { act: activity([agent()]), err: null, down: null };
  const conn = { u: OWNER, id: "aa11", name: "家里" };
  const w = new HxoaWatch({
    conns: () => [conn],
    enabled: () => true,
    activity: async () => {
      if (state.err) throw state.err;
      return parsed(state.act);
    },
    notify: async (_u, n) => void sent.push(n),
    isDown: (e) => e instanceof HxoaDown,
    down: (_c, now) => (state.down ??= { since: now, sent: false }),
    downSent: () => void (state.down = { ...state.down!, sent: true }),
    up: () => {
      const d = state.down;
      state.down = null;
      return d;
    },
  });
  return { w, sent, state };
}

test("提醒去重: 同一计划 / 检查点 / 卡住的命令只发一次, 跨轮窗口不重叠也不漏", async () => {
  const { w, sent, state } = rig();
  state.act = activity([agent({ plan: { steps: ["a"], done: 0, at: iso(T0 - 1000) } })]);
  await w.tick(T0);
  await w.tick(T0 + 1000);
  assert.equal(sent.length, 1);
  assert.match(sent[0]!.title!, /新计划/);
  assert.deepEqual(sent[0]!.open, { to: "plugin", plugin: "hengxin666.hxoa", path: [HXOA_ACTIVITY_MOUNT] });
  state.act = activity([agent({ plan: { steps: ["a"], done: 0, at: iso(T0 - 1000) }, ckpt: { phase: "ship", decision: "开 PR", at: iso(T0 + 20_000) } })], T0 + 30_000);
  await w.tick(T0 + 30_000);
  state.act = activity([agent({ plan: { steps: ["a"], done: 0, at: iso(T0 - 1000) }, ckpt: { phase: "ship", decision: "开 PR", at: iso(T0 + 20_000) } })], T0 + 60_000);
  await w.tick(T0 + 60_000);
  assert.deepEqual(sent.map((n) => n.title), ["hark/impl 定了新计划", "hark/impl 要交付"]);
});

test("断线提醒: 连续两轮连不上才发一次, 恢复时发 已恢复 带断了多久, 回了错误不算断线", async () => {
  const { w, sent, state } = rig();
  state.err = new HxoaDown("连不上 hxoa: 530");
  await w.tick(T0);
  assert.equal(sent.length, 0, "第一轮不发");
  await w.tick(T0 + WATCH_EVERY_MS);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.title, "hxoa 家里 连不上了");
  await w.tick(T0 + 2 * WATCH_EVERY_MS);
  await w.tick(T0 + 3 * WATCH_EVERY_MS);
  assert.equal(sent.length, 1, "断着不重复发");
  state.err = null;
  await w.tick(T0 + 15 * MIN);
  assert.equal(sent.length, 2);
  assert.equal(sent[1]!.title, "hxoa 家里 已恢复");
  assert.equal(sent[1]!.text, "断开了 15 分钟");
  assert.equal(sent[1]!.key, sent[0]!.key, "恢复覆盖断线那条");
  await w.tick(T0 + 16 * MIN);
  assert.equal(sent.length, 2, "恢复也只发一次");
  state.err = new HxoaDown("x");
  await w.tick(T0 + 20 * MIN);
  state.err = null;
  await w.tick(T0 + 20 * MIN + 10_000);
  assert.equal(sent.length, 2, "一轮抖动不提醒, 也没有 已恢复");
  state.err = new ApiFail(401, "hxoa", "hxoa 401: 管理令牌无效");
  await w.tick(T0 + 30 * MIN);
  await w.tick(T0 + 30 * MIN + DOWN_AFTER_MS + 1000);
  assert.equal(sent.length, 2, "hxoa 回了错误说明连得上");
});

/** 假 hxoa: hello 与活动; mode 切换老版本 (404) 与断线 (隧道 530)。 */
function fake(mode: { v: "ok" | "old" | "down" }) {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const path = new URL(String(input)).pathname.replace("/v1/admin", "");
    if (new Headers(init?.headers).get("Authorization") !== `Bearer ${TOKEN}`) return Response.json({ ok: false, error: "x" }, { status: 401 });
    if (path === "/hello") return Response.json({ ok: true, server: "hxoad/2.14.0", admin: "aioa", public_url: "https://h.example" });
    if (mode.v === "down") return new Response("error code: 1033", { status: 530 });
    if (path === "/activity" && mode.v === "ok") return Response.json(activity([agent(), agent({ id: "c3d4:", agent: "", state: "quiet", current: undefined })], Date.now()));
    return Response.json({ ok: false, error: "not found" }, { status: 404 });
  };
}

test("服务与活动页: 代理活动, 老 hxoa 给升级提示, 断线红色提示带时长; 界面合法并每 5 秒刷新", async () => {
  const mode = { v: "ok" as "ok" | "old" | "down" };
  const sql = memSql();
  const hub = new HxoaHub(env, sql, OWNER, fake(mode) as typeof fetch);
  const s = hub.of(OWNER);
  expectView(await renderActivity(s), { slot: "app.page" });
  const c = await s.add({ name: "家里", base: "https://h.example", token: TOKEN });
  const a = await s.activity(c.id);
  assert.equal(a.agents.length, 2);
  const v = await renderActivity(s);
  expectView(v, { slot: "app.page" });
  assert.equal(v.refresh?.everySec, 5);
  const json = JSON.stringify(v);
  assert.ok(json.includes("正在跑 npm test") && json.includes("\"live\":true") && json.includes("静默 1 个"));
  assert.ok(!json.includes(TOKEN));
  mode.v = "old";
  await assert.rejects(s.activity(c.id), (e: unknown) => e instanceof ApiFail && e.status === 404 && e.code === "hxoa_old" && e.message === HXOA_ACTIVITY_OLD);
  expectView(await renderActivity(s), { slot: "app.page" });
  mode.v = "down";
  await assert.rejects(s.activity(c.id), (e: unknown) => e instanceof HxoaDown);
  const t = Date.now();
  await renderActivity(s, t - 3 * MIN);
  const dv = await renderActivity(s, t);
  expectView(dv, { slot: "app.page" });
  assert.match(JSON.stringify(dv), /已断开 3 分钟/);
  assert.equal(s.conns()[0]!.down?.since, t - 3 * MIN, "断线时刻只记第一次");
  mode.v = "ok";
  await renderActivity(s);
  assert.equal(s.conns()[0]!.down, undefined, "没提醒过的断线, 页面连上就清掉");
  s.setWatch(c.id, false);
  assert.equal(s.conns()[0]!.watch, false);
  assert.deepEqual(sparkSum([[1, 2, 3], [5]]), [1, 2, 8]);
});
