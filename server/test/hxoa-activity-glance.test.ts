import assert from "node:assert/strict";
import { test } from "node:test";
import { memSql } from "./sql";

const { parseHxoaActivity } = await import("@hx-aioa/protocol");
const { HxoaHub } = await import("../src/hxoa/plugin");
const { renderActivity } = await import("../src/hxoa/activity-view");
const { actHxoa } = await import("../src/hxoa/view-act");
const { expectView } = await import("./expect-view");

// 活动页一眼版 (#1739): 按 需要你看 / 在做 / 等你 / 已结束 分组, 一个 Agent 一行写 哪个 issue, 第几步, 此刻在干什么
const env = { TOKEN_SECRET: "s3cret" } as never;
const OWNER = "u-owner";
const TOKEN = "hxadm_abcdefgh12345678";
const T0 = Date.parse("2026-12-27T15:26:00Z");
const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();

/** 形状照 hxoad 2.31 真实回包的一条 (cf-/cfedge, #2140): 结构化计划 6 项做完 3 项, 提到 issue, fate active。 */
const lane = (over: Record<string, unknown> = {}) => ({
  id: "c772:@cfedge",
  ws: "HX-AIOA",
  home: false,
  tok: "c772",
  label: "cf-",
  agent: "",
  session: "cfedge",
  state: "idle",
  plan: { steps: ["量启动读基线", "写边缘缓存模块", "计量记命中数", "Web 启动读带启动头", "补单测与登记", "开 PR 合入部署"], done: 3, at: iso(T0 - 7 * MIN) },
  ckpt: { phase: "step", decision: "start", at: iso(T0 - 7 * MIN) },
  ops: 120,
  writes: 14,
  files: ["server/src/bus/edge-read.ts"],
  repos: ["HX-AIOA"],
  started: iso(T0 - 27 * MIN),
  last: iso(T0 - 4 * MIN),
  recent: [
    { id: 11705, at: iso(T0 - 4 * MIN), op: "write", act: "container", target: "server/src/sql-meter-hub.ts" },
    { id: 11691, at: iso(T0 - 5 * MIN), op: "exec", target: "pnpm run typecheck", dur: 9000, ok: false },
  ],
  spark: [0, 2, 3],
  ckpts: 8,
  fails: 1,
  attention: [],
  links: [{ repo: "HengXin666/HX-AIOA", num: 2140, kind: "issue", url: "https://github.com/HengXin666/HX-AIOA/issues/2140", at: iso(T0 - 14 * MIN) }],
  phases: [],
  steps: [
    { id: "e1", title: "量启动读基线", state: "done", src: "plan", note: "按小时拆出 7 类启动读" },
    { id: "e2", title: "写边缘缓存模块", state: "done", src: "plan", note: "新建 edge-read.ts" },
    { id: "e3", title: "计量记命中数", state: "done", src: "plan" },
    { id: "e4", title: "Web 启动读带启动头", state: "current", src: "plan", note: "start" },
    { id: "e5", title: "补单测与登记", state: "pending", src: "plan" },
    { id: "e6", title: "开 PR 合入部署", state: "pending", src: "plan" },
    { id: "x1", title: "撤掉的", state: "dropped", src: "plan" },
  ],
  spec: { issue: "https://github.com/HengXin666/HX-AIOA/issues/2140", arch: "边缘缓存", v: 1 },
  fate: { status: "active", at: iso(T0 - 4 * MIN) },
  ...over,
});

type Src = { agents: unknown[]; pstore?: Map<string, unknown> };
function fake(src: Src) {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const path = url.pathname.replace("/v1/admin", "");
    if (path === "/hello") return Response.json({ ok: true, server: "hxoad/2.31.40", admin: "aioa", public_url: "https://h.example" });
    if (path.startsWith("/pstore/")) {
      const m = (src.pstore ??= new Map());
      if ((init?.method ?? "GET") === "PUT") for (const r of (JSON.parse(String(init?.body)) as { records: { key: string; value: unknown }[] }).records) m.set(r.key, r.value);
      return Response.json({ records: [...m].map(([key, value]) => ({ key, at: 1, value })) });
    }
    if (path === "/activity") return Response.json({ now: iso(T0), agents: src.agents });
    return Response.json({ ok: false }, { status: 404 });
  };
}
async function rig(agents: unknown[]) {
  const src: Src = { agents };
  const s = new HxoaHub(env, memSql(), OWNER, fake(src) as typeof fetch).of(OWNER);
  const c = await s.add({ name: "VPS", base: "https://h.example", token: TOKEN });
  return { s, c, src };
}

type View = Awaited<ReturnType<typeof renderActivity>>;
type Cell = { label: string; value?: string; time?: { at: number; fmt: string } };
type Row = { id: string; title: string; facts?: Cell[]; value?: string; note?: string; tone?: string; time?: { fmt: string; label?: string }; badges?: { text: string }[]; links?: { label: string; url: string }[]; actions?: { call: string }[]; detail?: { t: string; rows?: { title: string; badges?: { text: string }[] }[] }[] };
type Group = { t: "group"; title: string; count?: string; nodes: { t: string; rows?: Row[]; text?: string }[] };
const groups = (v: View) => v.nodes.filter((n): n is never => n.t === "group") as unknown as Group[];
const rowsOf = (v: View, title: string) => groups(v).find((g) => g.title === title)?.nodes.find((n) => n.t === "list")?.rows ?? [];
const texts = (v: View) => v.nodes.filter((n) => n.t === "text").map((n) => (n as { text: string }).text);

test("一眼版: 真实形状的一行写 名字 · 会话, issue · 第几步 · 步骤名, 刚做了什么; 点开是计划各项 (不含撤掉的)", async () => {
  const { s } = await rig([lane()]);
  const v = await renderActivity(s, T0);
  expectView(v, { slot: "app.page" });
  assert.deepEqual(groups(v).map((g) => [g.title, g.count]), [["在做", "1 个"]]);
  const r = rowsOf(v, "在做")[0]!;
  assert.equal(r.title, "cf- · cfedge");
  assert.deepEqual(r.facts, [{ label: "issue", value: "#2140" }, { label: "第 4/6 步", value: "Web 启动读带启动头" }, { label: "动过", time: { at: T0 - 4 * MIN, fmt: "ago" } }]);
  assert.equal(r.value, "3/6", "右侧写做完几步");
  assert.equal(r.badges, undefined, "都在同一个工作区时不标工作区");
  assert.equal(r.note, "刚改了 src/sql-meter-hub.ts");
  assert.deepEqual(r.links, [{ label: "#2140", url: "https://github.com/HengXin666/HX-AIOA/issues/2140" }]);
  const plan = r.detail!.find((d) => d.t === "list")!.rows!;
  assert.deepEqual(plan.map((x) => [x.title, x.badges?.[0]?.text]), [["量启动读基线", "做完"], ["写边缘缓存模块", "做完"], ["计量记命中数", "做完"], ["Web 启动读带启动头", "在做"], ["补单测与登记", "没开始"], ["开 PR 合入部署", "没开始"]]);
  assert.ok(r.detail!.some((d) => d.t === "rail"), "原始操作流收在展开里");
  assert.equal(v.kpi?.[0]?.value, "1", "顶上写并行在做几个");
});

test("分组: 10 分钟内动过 = 在做, 停下 = 等你 (写停了多久与停在哪), fate done = 已结束, 归档 / 做完超时 / 只连上读几下的只计数", async () => {
  const { s } = await rig([
    lane(),
    lane({ id: "w:@x", session: "x", last: iso(T0 - 40 * MIN), ckpt: { phase: "block", decision: "等 Heng_Xin 确认方向", at: iso(T0 - 40 * MIN) }, attention: [{ kind: "stalled", at: iso(T0 - 30 * MIN), text: "Web 启动读带启动头" }] }),
    lane({ id: "d:@y", session: "y", fate: { status: "done", at: iso(T0 - 8 * MIN) }, ckpt: { phase: "verify", decision: "11 张截图进图例段", at: iso(T0 - 8 * MIN) }, plan: { steps: ["a", "b"], done: 2, at: iso(T0) }, steps: [{ id: "a", title: "a", state: "done", src: "plan" }, { id: "b", title: "b", state: "done", src: "plan" }] }),
    lane({ id: "h:@z", session: "z", fate: { status: "done", hidden: true, at: iso(T0 - 90 * MIN) } }),
    lane({ id: "a:@q", session: "q", fate: { status: "archived", at: iso(T0 - 8 * 60 * MIN) } }),
    lane({ id: "l:@r", session: "r", plan: undefined, ckpt: undefined, ckpts: 0, writes: 0, steps: [], links: [], spec: undefined, recent: [{ id: 1, at: iso(T0 - MIN), op: "connect", target: "" }] }),
  ]);
  const v = await renderActivity(s, T0);
  expectView(v, { slot: "app.page" });
  assert.deepEqual(groups(v).map((g) => g.title), ["在做", "等你", "已结束"]);
  const w = rowsOf(v, "等你")[0]!;
  assert.deepEqual([w.note, w.facts?.[2]], ["停在: 等 Heng_Xin 确认方向", { label: "停了", time: { at: T0 - 40 * MIN, fmt: "span" } }]);
  const d = rowsOf(v, "已结束")[0]!;
  assert.deepEqual([d.facts?.[1], d.value, d.note], [{ label: "计划", value: "2 步都做完了", tone: "success" }, "2/2", "11 张截图进图例段"]);
  assert.deepEqual(texts(v), ["另有 1 个连接只读了几下没动手, 2 个已结束超过 30 分钟或 6 小时没动, 没列出"]);
});

test("需要你看: 被拒或失败后没再动的才算, 它自己接着干了就回原组带一个 被拒过 标; 标为已看后消失, 跑太久一直在", async () => {
  const denied = { kind: "denied", at: iso(T0 - 4 * MIN), text: "记 mode 之前写入" };
  const { s, c } = await rig([
    lane({ attention: [denied] }),
    lane({ id: "m:@moved", session: "moved", attention: [{ ...denied, at: iso(T0 - 20 * MIN) }] }),
    lane({ id: "e:@long", session: "long", current: { op: "exec", target: "pnpm test", since: iso(T0 - 15 * MIN) }, attention: [{ kind: "long_exec", at: iso(T0 - 5 * MIN), text: "pnpm test" }] }),
  ]);
  const v = await renderActivity(s, T0);
  expectView(v, { slot: "app.page" });
  const attn = rowsOf(v, "需要你看");
  assert.deepEqual(attn.map((r) => [r.title, r.note, r.tone]), [["cf- · cfedge", "被 pstack 拒绝: 记 mode 之前写入", "danger"], ["cf- · long", "命令跑得太久: pnpm test", "warning"]]);
  assert.deepEqual(attn[1]!.facts?.at(-1), { label: "已", time: { at: T0 - 5 * MIN, fmt: "span" } });
  const moved = rowsOf(v, "在做").find((r) => r.title === "cf- · moved")!;
  assert.ok(moved.badges?.some((b) => b.text === "被 pstack 拒绝过"));
  assert.ok(!(v.nodes[0] as { items: { call: string }[] }).items.every((a) => a.call !== "seenAll"), "有要看的时给 全部标为已看");
  await actHxoa(s, "seen", { conn: c.id, lane: "c772:@cfedge" });
  const after = await renderActivity(s, T0);
  assert.deepEqual(rowsOf(after, "需要你看").map((r) => r.title), ["cf- · long"], "已看的被拒回到在做");
});

test("老 hxoad (没有 fate, links, steps, session): 按同样的阈值推分组, issue 不写, 第几步取 plan", async () => {
  const old = (over: Record<string, unknown>) => {
    const a: Record<string, unknown> = { ...lane(over) };
    for (const k of ["fate", "links", "steps", "session", "spec", "phases"]) delete a[k];
    return a;
  };
  const { s } = await rig([old({}), old({ id: "q:2", label: "q2", last: iso(T0 - 7 * 60 * MIN) }), old({ id: "q:3", label: "q3", plan: { steps: ["a"], done: 1, at: iso(T0) }, last: iso(T0 - 20 * MIN) })]);
  const v = await renderActivity(s, T0);
  expectView(v, { slot: "app.page" });
  assert.deepEqual(groups(v).map((g) => g.title), ["在做", "已结束"]);
  assert.deepEqual(rowsOf(v, "在做")[0]!.facts?.map((c) => c.label), ["第 4/6 步", "动过"], "没有 links 就不写 issue");
  assert.match(texts(v)[0]!, /1 个已结束超过 30 分钟或 6 小时没动/);
});

test("活动校验: links / fate / session / spec.issue 留下, 坏的 link 与认不出的 fate 只丢那一项; links 为 null 当空", () => {
  const a = parseHxoaActivity({ now: iso(T0), agents: [lane({ links: [{ repo: "a/b", num: 1, url: "https://github.com/a/b/issues/1", at: iso(T0) }, { repo: "a/b", num: -1, url: "x", at: "昨天" }], fate: { status: "future" } }), lane({ links: null, spec: { issue: 3 } })] });
  if (typeof a === "string") assert.fail(a);
  assert.equal(a.skipped, undefined);
  assert.deepEqual(a.agents[0]!.links?.map((l) => l.num), [1]);
  assert.equal(a.agents[0]!.fate, undefined);
  assert.equal(a.agents[0]!.session, "cfedge");
  assert.equal(a.agents[0]!.issue, "https://github.com/HengXin666/HX-AIOA/issues/2140");
  assert.deepEqual([a.agents[1]!.links, a.agents[1]!.issue], [undefined, undefined]);
});
