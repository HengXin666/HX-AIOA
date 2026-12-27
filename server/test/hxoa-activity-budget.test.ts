import assert from "node:assert/strict";
import { test } from "node:test";
import { memSql } from "./sql";

const { checkPluginView, MAX_VIEW_BYTES, HXOA_ATTN_KINDS, HXOA_RECENT_MAX, HXOA_FILES_MAX } = await import("@hx-aioa/protocol");
const { HxoaHub } = await import("../src/hxoa/plugin");
const { renderActivity } = await import("../src/hxoa/activity-view");
const { expectView } = await import("./expect-view");

// 活动页的字节与节点预算 (p16, #1739 一眼版): Agent 多或文本长时也不能超出插件界面上限, 先裁每行展开里的东西, 最后才少列行
const env = { TOKEN_SECRET: "s3cret" } as never;
const OWNER = "u-owner";
const TOKEN = "hxadm_abcdefgh12345678";
const T0 = Date.parse("2026-12-19T10:00:00Z");
const MIN = 60_000;
const iso = (ms: number) => new Date(ms).toISOString();
const long = (s: string, n: number) => s.repeat(Math.ceil(n / s.length)).slice(0, n);

/** 满配的一个 Agent: 时间线, 文件, 原因都到契约上限, 文本都很长。 */
function full(i: number, n = 1900) {
  return {
    id: `t${i}:impl${i}`,
    ws: `工作区-${i % 5}`,
    home: i % 5 === 0,
    tok: `t${i}`,
    label: `hark${i}`,
    agent: `impl${i}`,
    state: "working",
    current: { op: "exec", target: long("pnpm test --filter 很长的命令 ", n), since: iso(T0 - 2 * MIN) },
    plan: { steps: Array.from({ length: 20 }, (_, k) => long(`第 ${k} 步 `, n)), done: 3, at: iso(T0 - 20 * MIN) },
    ckpt: { phase: long("impl", 200), decision: long("决定 ", n), result: long("结果 ", n), at: iso(T0 - 5 * MIN) },
    ops: 999,
    writes: 99,
    ckpts: 9,
    fails: 4,
    files: Array.from({ length: HXOA_FILES_MAX }, (_, k) => `${long("dir/很深的目录/", 400)}file${k}.ts`),
    repos: ["apps/HX-AIOA", "apps/hxoa"],
    started: iso(T0 - 30 * MIN),
    last: iso(T0 - 10_000),
    recent: Array.from({ length: HXOA_RECENT_MAX }, (_, k) => ({ id: i * 100 + k, at: iso(T0 - k * 1000), op: "exec", act: "run", target: long("server/src/很长的路径 ", n), dur: 1200, ok: k % 3 !== 0 })),
    spark: Array.from({ length: 30 }, (_, k) => k % 4),
    attention: HXOA_ATTN_KINDS.map((kind, k) => ({ kind, at: iso(T0 - (k + 1) * MIN), text: long(`原因 ${kind} `, n) })),
    last_err: { kind: "exec_failed", at: iso(T0 - MIN), text: long("错误 ", n) },
  };
}

async function page(agents: unknown[]) {
  const fetcher = async (input: RequestInfo | URL): Promise<Response> => {
    const path = new URL(String(input)).pathname.replace("/v1/admin", "");
    if (path === "/hello") return Response.json({ ok: true, server: "hxoad/2.14.5", admin: "aioa", public_url: "https://h.example" });
    if (path === "/activity") return Response.json({ now: iso(T0), agents });
    return Response.json({ ok: false, error: "not found" }, { status: 404 });
  };
  const s = new HxoaHub(env, memSql(), OWNER, fetcher as typeof fetch).of(OWNER);
  await s.add({ name: "家里", base: "https://h.example", token: TOKEN });
  return renderActivity(s, T0);
}

type View = Awaited<ReturnType<typeof renderActivity>>;
const walk = (v: View) => {
  const out: Record<string, unknown>[] = [];
  const go = (x: unknown) => {
    if (Array.isArray(x)) x.forEach(go);
    else if (x && typeof x === "object") {
      if ("t" in x) out.push(x as Record<string, unknown>);
      Object.values(x).forEach(go);
    }
  };
  go(v.nodes);
  return out;
};
type Row = { id: string; note?: string; detail?: { t: string; items?: unknown[]; rows?: unknown[] }[] };
const rowsOf = (v: View) => walk(v).filter((n) => n.t === "list" && Array.isArray(n.rows) && (n.rows as Row[]).some((r) => r.id.includes(":t"))).flatMap((n) => n.rows as Row[]);

test("活动页预算: 60 个满配 Agent 不超过字节与节点上限, 协议校验通过, 每个一行", async () => {
  const v = await page(Array.from({ length: 60 }, (_, i) => full(i)));
  assert.ok(JSON.stringify(v).length <= MAX_VIEW_BYTES, `界面 ${JSON.stringify(v).length} 字节`);
  assert.deepEqual(checkPluginView(v), []);
  expectView(v, { slot: "app.page" });
  assert.equal(rowsOf(v).length, 60);
});

test("活动页预算: 400 个满配 Agent 时每组只列最近的, 写明还有几个, 仍然合法", async () => {
  const v = await page(Array.from({ length: 400 }, (_, i) => full(i)));
  assert.ok(JSON.stringify(v).length <= MAX_VIEW_BYTES, `界面 ${JSON.stringify(v).length} 字节`);
  assert.deepEqual(checkPluginView(v), []);
  expectView(v, { slot: "app.page" });
  assert.match(JSON.stringify(v), /还有 \d+ 个 · 界面放不下/);
  assert.ok(rowsOf(v).length < 400);
});

test("活动页预算: 80 个满配 Agent 先裁展开里的操作流与文件片, 行一个不少", async () => {
  const v = await page(Array.from({ length: 80 }, (_, i) => full(i)));
  assert.ok(JSON.stringify(v).length <= MAX_VIEW_BYTES);
  expectView(v, { slot: "app.page" });
  const rs = rowsOf(v);
  assert.equal(rs.length, 80, "先裁行里的东西, 不丢行");
  const rail = rs[0]!.detail?.find((d) => d.t === "rail");
  assert.ok(!rail || (rail.items?.length ?? 0) < 15, "操作流被裁");
});

test("活动页预算: 少量 Agent 不裁, 长文件路径截断留文件名", async () => {
  const v = await page([full(1)]);
  expectView(v, { slot: "app.page" });
  const r = rowsOf(v)[0]!;
  assert.equal((r.detail!.find((d) => d.t === "rail")!.items ?? []).length, 15);
  const chips = r.detail!.find((d) => d.t === "chips") as unknown as { items: string[] };
  assert.equal(chips.items.length, 20);
  assert.ok(chips.items.every((p) => p.length <= 120 && /file\d+\.ts$/.test(p)), "路径从头截, 文件名留着");
});

test("活动页预算: 同一组 250 个 Agent 也不超过一张列表的上限", async () => {
  const v = await page(Array.from({ length: 250 }, (_, i) => ({ ...full(i, 40), ws: "HX-AIOA", attention: [] })));
  expectView(v, { slot: "app.page" });
  assert.ok(rowsOf(v).length <= 200);
  assert.match(JSON.stringify(v), /还有 \d+ 个/);
});
