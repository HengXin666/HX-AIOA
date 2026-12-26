import assert from "node:assert/strict";
import { test } from "node:test";
import { memSql } from "./sql";

const { HXOA_ACTIVITY_MOUNT, HXOA_ACTIVITY_OLD, parseHxoaActivity, hxoaAgentName } = await import("@hx-aioa/protocol");
const { HxoaHub } = await import("../src/hxoa/plugin");
const { HxoaDown } = await import("../src/hxoa/service");
const { renderActivity, sparkSum, cardState } = await import("../src/hxoa/activity-view");
const { actHxoa } = await import("../src/hxoa/view-act");
const { HxoaWatch, scanActivity, ckptKind, DOWN_AFTER_MS, WATCH_EVERY_MS, WATCH_IDLE_MS } = await import("../src/hxoa/watch");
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
  const skip = (over: Record<string, unknown>) => parsed(activity([agent(), agent(over)])).skipped?.[0] ?? "";
  assert.match(skip({ state: "busy" }), /agents\[1\]\.state/);
  assert.match(skip({ current: { op: "exec", target: "x" } }), /agents\[1\]\.current/);
  assert.match(skip({ recent: [{ at: "昨天", op: "x", target: "y" }] }), /recent\[0\]/);
  assert.match(skip({ files: [1] }), /files/);
  assert.equal(parsed(activity([agent(), agent({ files: [1] })])).agents.length, 1, "坏的那个丢掉, 好的照常");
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
  assert.match(parsed(activity([agent({ ckpts: -1 })])).skipped?.[0] ?? "", /agents\[0\]\.ckpts/);
  assert.match(parsed(activity([agent({ fails: "2" })])).skipped?.[0] ?? "", /agents\[0\]\.fails/);
  assert.match(parsed(activity([agent({ attention: "x" })])).skipped?.[0] ?? "", /agents\[0\]\.attention/);
  assert.match(parsed(activity([agent({ attention: [{ kind: "denied", at: "昨天", text: "a.go" }] })])).skipped?.[0] ?? "", /attention\[0\]/);
  assert.match(parsed(activity([agent({ last_err: { kind: "denied", text: "a.go" } })])).skipped?.[0] ?? "", /last_err/);
  assert.match(parsed(activity([agent({ recent: [{ id: "a", at: iso(T0), op: "read", target: "x" }] })])).skipped?.[0] ?? "", /recent\[0\]/);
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

// #1043: 空闲时 5 分钟一轮, 有事在做 30 秒一轮; 空闲久了 (进程换过) 窗口按空闲间隔, 不漏期间的计划
test("提醒节奏: 有命令在跑或刚定计划 30 秒一轮, 空闲 5 分钟一轮, 刚断线 30 秒后确认, 断着提醒过的按空闲", async () => {
  const { w, sent, state } = rig();
  await w.tick(T0);
  assert.equal(w.nextIn(), WATCH_EVERY_MS, "有命令在跑");
  const idle = agent({ current: undefined, state: "quiet", plan: { steps: ["a"], done: 1, at: iso(T0 - 40 * MIN) }, ckpt: { phase: "impl", decision: "x", at: iso(T0 - 30 * MIN) } });
  state.act = activity([idle], T0 + 30_000);
  await w.tick(T0 + 30_000);
  assert.equal(w.nextIn(), WATCH_IDLE_MS, "没命令在跑, 计划检查点都旧了");
  state.act = activity([{ ...idle, plan: { steps: ["b"], done: 0, at: iso(T0 + 30_000 + 4 * MIN) } }], T0 + 30_000 + WATCH_IDLE_MS);
  await w.tick(T0 + 30_000 + WATCH_IDLE_MS);
  assert.equal(sent.length, 1, "空闲那 5 分钟里定的计划照样提醒");
  assert.equal(w.nextIn(), WATCH_EVERY_MS, "刚定计划回到 30 秒");
  const fresh = rig();
  fresh.state.act = activity([{ ...idle, plan: { steps: ["c"], done: 0, at: iso(T0 - 4 * MIN) } }]);
  await fresh.w.tick(T0);
  assert.equal(fresh.sent.length, 1, "进程换过 (没有上一轮): 窗口按空闲间隔, 不漏 4 分钟前的计划");
  const d = rig();
  d.state.err = new HxoaDown("530");
  await d.w.tick(T0);
  assert.equal(d.w.nextIn(), WATCH_EVERY_MS, "刚断线: 30 秒后确认");
  await d.w.tick(T0 + WATCH_EVERY_MS);
  assert.equal(d.sent.length, 1);
  await d.w.tick(T0 + 2 * WATCH_EVERY_MS);
  assert.equal(d.w.nextIn(), WATCH_IDLE_MS, "断着已提醒过: 按空闲, 不为长期离线一直 30 秒唤醒");
  d.state.err = null;
  d.state.act = activity([idle], T0 + 10 * MIN);
  await d.w.tick(T0 + 10 * MIN);
  assert.equal(d.sent.at(-1)!.title, "hxoa 家里 已恢复");
});

/** 假 hxoa: hello 与活动 (src.agents / src.now 随时可改); mode 切换老版本 (404) 与断线 (隧道 530)。 */
type Src = { agents?: unknown[]; now?: number; pstore?: Map<string, unknown> };

/** 假 hxoad 的 pstore (hxoa #121, #1442 上次查看存这里): 按 key 覆盖写, prefix 列, key / prefix 删。 */
function fakePstore(src: Src, url: URL, init?: RequestInit): Response {
  const m = (src.pstore ??= new Map());
  const q = url.searchParams;
  const method = init?.method ?? "GET";
  if (method === "PUT") for (const r of (JSON.parse(String(init?.body)) as { records: { key: string; value: unknown }[] }).records) m.set(r.key, r.value);
  if (method === "DELETE") for (const k of [...m.keys()]) if (k === q.get("key") || (q.get("prefix") && k.startsWith(q.get("prefix")!))) m.delete(k);
  return Response.json(method === "GET" ? { records: [...m].filter(([k]) => k.startsWith(q.get("prefix") ?? "")).map(([key, value]) => ({ key, at: 1, value })) } : { ok: true });
}

function fake(mode: { v: "ok" | "old" | "down" }, src: Src = {}) {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const path = url.pathname.replace("/v1/admin", "");
    if (new Headers(init?.headers).get("Authorization") !== `Bearer ${TOKEN}`) return Response.json({ ok: false, error: "x" }, { status: 401 });
    if (path === "/hello") return Response.json({ ok: true, server: "hxoad/2.14.0", admin: "aioa", public_url: "https://h.example" });
    if (mode.v === "down") return new Response("error code: 1033", { status: 530 });
    if (path.startsWith("/pstore/")) return fakePstore(src, url, init);
    if (path === "/activity" && mode.v === "ok") return Response.json(activity(src.agents ?? [agent(), agent({ id: "c3d4:", agent: "", state: "quiet", current: undefined })], src.now ?? Date.now()));
    return Response.json({ ok: false, error: "not found" }, { status: 404 });
  };
}

type View = Awaited<ReturnType<typeof renderActivity>>;
type Node = View["nodes"][number];
const find = <T extends Node["t"]>(v: View | Node[], t: T): Extract<Node, { t: T }>[] => {
  const out: Node[] = [];
  const walk = (ns: Node[]) =>
    ns.forEach((n) => {
      if (n.t === t) out.push(n);
      if ("nodes" in n && Array.isArray(n.nodes)) walk(n.nodes as Node[]);
    });
  walk(Array.isArray(v) ? v : v.nodes);
  return out as Extract<Node, { t: T }>[];
};
const cards = (v: View) => find(v, "cards").flatMap((n) => n.items);
const card = (v: View, id: string) => cards(v).find((c) => c.id.endsWith(`:${id}`))!;

async function rigPage(agents: unknown[], now = T0) {
  const src: Src = { agents, now };
  const sql = memSql();
  const s = new HxoaHub(env, sql, OWNER, fake({ v: "ok" }, src) as typeof fetch).of(OWNER);
  const c = await s.add({ name: "家里", base: "https://h.example", token: TOKEN });
  return { s, c, src, sql };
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
  assert.deepEqual(v.refresh, { data: true, everySec: 5 }, "没开推送的 hxoad 退回定时重取");
  assert.deepEqual((await renderActivity(s, Date.now(), undefined, () => true)).refresh, { data: true, everySec: 5 }, "开了推送但有 Agent 在干活仍每 5 秒 (#1189)");
  const json = JSON.stringify(v);
  assert.ok(json.includes("npm test") && json.includes("原始操作流"));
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

test("状态词 (同 hxoa 本机面板): 在跑命令 = 在做, 计划做完 = 已结束, idle = 等待, quiet = 空闲", () => {
  const st = (over: Record<string, unknown>) => cardState(parsed(activity([agent(over)])).agents[0]!);
  assert.equal(st({}), "doing");
  assert.equal(st({ state: "idle" }), "doing", "还有命令在跑就是在做");
  assert.equal(st({ state: "working", current: undefined }), "doing");
  assert.equal(st({ state: "quiet", current: undefined, plan: { steps: ["a", "b"], done: 2, at: iso(T0) } }), "done");
  assert.equal(st({ state: "idle", current: undefined }), "waiting");
  assert.equal(st({ state: "quiet", current: undefined }), "idle");
});

test("分组与卡片: 每个工作区一组 (home 库标签, n 个 Agent), 卡片带计划, 检查点, 正在做, 最后错误, 小事实与收起的操作流", async () => {
  const solved = { kind: "exec_failed", at: iso(T0 - 3 * MIN), text: "npm test" };
  const { s } = await rigPage([
    agent({ ckpts: 2, fails: 1, last_err: solved, recent: [{ id: 7, at: iso(T0 - 10_000), op: "exec", target: "npm test", dur: 1200, ok: false }] }),
    agent({ id: "e5f6:", tok: "e5f6", label: "claude", agent: "", state: "idle", current: undefined, plan: undefined, ckpt: undefined, attention: [solved], last_err: solved }),
    agent({ id: "b9b0:home", ws: "HX-Home", home: true, tok: "b9b0", agent: "home", state: "quiet", current: undefined, plan: { steps: ["a"], done: 1, at: iso(T0) } }),
  ]);
  const v = await renderActivity(s, T0);
  expectView(v, { slot: "app.page" });
  const gs = find(v, "group");
  assert.deepEqual(gs.map((g) => [g.title, g.count, g.badge?.text, g.icon]), [["HX-AIOA", "2 个 Agent", undefined, "folder"], ["HX-Home", "1 个 Agent", "home 库", "file-text"]]);
  const c = card(v, "c3d4:impl");
  assert.deepEqual([c.prefix, c.title, c.state], ["hark/", "impl", "doing"]);
  assert.deepEqual(c.plan, { i: 1, n: 3, step: "服务端" });
  assert.deepEqual([c.ckpt?.label, c.ckpt?.text, c.ckpt?.time?.fmt], ["实现", "协议写完", "ago"]);
  assert.deepEqual([c.now?.text, c.now?.time?.fmt, c.now?.time?.label, c.now?.tone], ["npm test", "span", "已跑 ", "default"]);
  assert.deepEqual([c.err?.label, c.err?.tone, c.err?.note], ["命令失败", "muted", "已解决"], "已不在 attention 里的错误是已解决");
  assert.deepEqual(c.facts?.map((f) => f.label), ["开始", "改了", "操作"]);
  assert.equal(c.fold, "原始操作流");
  assert.deepEqual(find(c.detail!, "rail")[0]!.items.map((r) => [r.id, r.tone, r.note]), [["o7", "danger", "失败 1.2 秒"]]);
  assert.equal(find(c.detail!, "chips")[0]!.items.length, 2);
  const open = card(v, "e5f6:");
  assert.deepEqual([open.prefix, open.title, open.state, open.err?.tone, open.now?.label], [undefined, "claude", "waiting", "danger", "上一步"]);
  assert.equal(card(v, "b9b0:home").state, "done");
  assert.equal(c.series, card(await renderActivity(s, T0), "c3d4:impl").series, "同一个 Agent 同色");
  const long = await rigPage([agent({ attention: [{ kind: "long_exec", at: iso(T0 - 6 * MIN), text: "npm test" }] })]);
  assert.equal(card(await renderActivity(long.s, T0), "c3d4:impl").now?.tone, "warning", "hxoad 判了跑太久就变警示色");
});

test("需要你看: 最早的在前, 第一次打开不算看过; 标为已看后事件类消失, 持续类留着", async () => {
  const attn = (over: Record<string, unknown>) => agent(over);
  const { s, c, src } = await rigPage([
    attn({ attention: [{ kind: "gate_failed", at: iso(T0 - 2 * MIN), text: "lint" }] }),
    attn({ id: "e5f6:", tok: "e5f6", label: "claude", agent: "", attention: [{ kind: "long_exec", at: iso(T0 - 12 * MIN), text: "go test ./..." }, { kind: "denied", at: iso(T0 - 5 * MIN), text: "a.go" }] }),
  ]);
  const v = await renderActivity(s, T0);
  expectView(v, { slot: "app.page" });
  const rows = find(v, "attention")[0]!.rows;
  assert.deepEqual(rows.map((r) => [r.who, r.what]), [["claude", "命令跑得太久"], ["claude", "被 pstack 拒绝"], ["hark/impl", "提交检查未过"]]);
  assert.deepEqual([rows[0]!.time?.fmt, rows[0]!.time?.label, rows[1]!.time?.fmt], ["span", "已 ", "ago"]);
  const ids = new Set(find(v, "cards").flatMap((n) => n.items.map((x) => x.id)));
  assert.ok(rows.every((r) => r.target && ids.has(r.target)), "每一行的 target 是同页一张卡片 (#637)");
  assert.deepEqual(rows[2]!.action, { call: "seen", label: "标为已看", args: { conn: c.id, lane: "c3d4:impl" }, icon: "eye" });
  await actHxoa(s, "seen", rows[1]!.action!.args!);
  const after = find(await renderActivity(s, T0), "attention")[0]!.rows;
  assert.deepEqual(after.map((r) => r.what), ["命令跑得太久", "提交检查未过"], "被拒绝已看, 跑太久还在");
  src.agents = [attn({ attention: [] })];
  assert.equal(find(await renderActivity(s, T0), "attention").length, 0, "没有就整块不画");
  await assert.rejects(actHxoa(s, "seen", { conn: c.id, lane: "" }), /lane 不对/);
});

test("自上次查看以来: 第一次打开记基线不算新; 之后按计数给 (存在服务端, 轮询不写), 全部标为已看后归零", async () => {
  const { s, src } = await rigPage([agent({ ckpts: 1, fails: 0, writes: 7 })], T0 - 10 * MIN);
  const v0 = await renderActivity(s, T0);
  expectView(v0, { slot: "app.page" });
  assert.deepEqual(find(v0, "digest")[0], { t: "digest", title: "自上次查看以来", items: [], quiet: "没有新变化" });
  assert.equal(card(v0, "c3d4:impl").fresh, undefined);
  const rows = () => src.pstore?.size ?? 0;
  assert.equal(rows(), 1, "第一次打开在 hxoad 记一条基线 (#1442, 不写 Hub)");
  src.now = T0;
  src.agents = [agent({ ckpts: 3, fails: 1, writes: 10, recent: [{ id: 9, at: iso(T0 - 1000), op: "write", target: "a.ts" }, { id: 8, at: iso(T0 - 20 * MIN), op: "read", target: "b.ts" }] }), agent({ id: "e5f6:", tok: "e5f6", label: "claude", agent: "", started: iso(T0 - MIN), ckpts: 1, writes: 2 })];
  const v1 = await renderActivity(s, T0);
  expectView(v1, { slot: "app.page" });
  const d = find(v1, "digest")[0]!;
  assert.deepEqual(d.items.map((x) => [x.label, x.value, x.tone]), [["个检查点", "3", undefined], ["次失败", "1", "danger"], ["个文件改动", "5", undefined]], "旧的 2+1+3, 新出现的 claude 从零算 1+0+2");
  assert.equal(d.note, "来自 2 个 Agent");
  assert.equal(d.action?.call, "seenAll");
  const c = card(v1, "c3d4:impl");
  assert.deepEqual(c.fresh, { text: "新 2 检查点 · 1 失败 · 3 改动", tone: "danger" });
  assert.deepEqual(find(c.detail!, "rail")[0]!.items.map((r) => r.fresh ?? false), [true, false], "上次查看之后的操作标新");
  assert.equal(rows(), 1, "轮询不写");
  await actHxoa(s, "seenAll", {});
  assert.equal(rows(), 2);
  const v2 = await renderActivity(s, T0);
  assert.equal(find(v2, "digest")[0]!.quiet, "没有新变化");
  assert.equal(card(v2, "c3d4:impl").fresh, undefined);
  src.agents = [agent({ started: iso(T0 - MIN), ckpts: 1, writes: 1 })];
  assert.deepEqual(card(await renderActivity(s, T0), "c3d4:impl").fresh?.text, "新 1 检查点 · 1 改动", "同一个 Agent 重新开始了从零算");
});

test("老 hxoad (没有 ckpts / attention / last_err / recent.id) 也能画; 多台 hxoa 每台一段", async () => {
  const old = (over: Record<string, unknown> = {}) => {
    const a = agent(over) as Record<string, unknown>;
    return a;
  };
  const { s } = await rigPage([old(), old({ id: "c3d4:", agent: "", state: "quiet", current: undefined })]);
  const v = await renderActivity(s, T0);
  expectView(v, { slot: "app.page" });
  assert.equal(find(v, "attention").length, 0);
  assert.equal(find(v, "section").length, 0, "只有一台时不套段");
  await s.add({ name: "公司", base: "https://h.example", token: TOKEN });
  const two = await renderActivity(s, T0);
  expectView(two, { slot: "app.page" });
  assert.deepEqual(find(two, "section").map((x) => x.title), ["家里", "公司"]);
});

test("活动校验 (#1739): hxoad 计划项全删后 plan.steps 是 null, 照常解析成 0 步, 不报 agents[i].plan", () => {
  // hxoad activity_view.go 复制计划时 append([]string(nil), ...) 把 0 步的计划序列化成 "steps": null
  const a = parsed(activity([agent(), agent({ id: "c3d4:w2", plan: { steps: null, done: 0, at: iso(T0) } })]));
  assert.deepEqual(a.agents[1]!.plan, { steps: [], done: 0, at: iso(T0) });
  assert.equal(cardState(a.agents[1]!), "doing");
  const go = parsed(activity([agent({ files: null, repos: null, recent: null, spark: null, attention: null, steps: null })])).agents[0]!;
  assert.deepEqual([go.files, go.repos, go.recent, go.spark, go.attention], [[], [], [], [], []], "Go 的 nil 切片都当空数组");
});

test("活动页 (#1739): 个别 Agent 格式不对只丢它并写明, 其余卡片照常; 全坏也不报整页错", async () => {
  const sql = memSql();
  const bad = agent({ id: "c3d4:x", state: "busy" });
  const src: Src = { agents: [agent(), bad] };
  const s = new HxoaHub(env, sql, OWNER, fake({ v: "ok" }, src) as typeof fetch).of(OWNER);
  await s.add({ name: "家里", base: "https://h.example", token: TOKEN });
  const v = await renderActivity(s);
  expectView(v, { slot: "app.page" });
  const json = JSON.stringify(v);
  assert.match(json, /1 个 Agent 的数据格式不对/);
  assert.match(json, /agents\[1\]\.state/);
  assert.ok(json.includes("npm test"), "好的 Agent 卡片还在");
  src.agents = [bad];
  const all = JSON.stringify(await renderActivity(s));
  assert.match(all, /1 个 Agent 的数据格式不对/);
  assert.ok(!all.includes("活动格式不对"), "不再整页报 502");
});
