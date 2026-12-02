import assert from "node:assert/strict";
import { test } from "node:test";
import { OWNER, hub, row } from "./sdk-fixture";

// 性能与可扩展性 (#176): 几十个服务端插件同时注册时, 门控与分发都只在内存里做, 不查库, 每次开销在微秒级
const { OWNER: NEED_OWNER, route } = await import("../src/core");
const N = 60;
const ROUNDS = 2000;
// 免费计划每个请求 CPU 10ms; 这里给宽松上限, 只防数量级退化 (CI 机器慢也不误报)
const GATE_US = 50;
// 60 段 pipeline 平时 200 到 330µs, 整套测试并行跑时会翻倍; 给到 1.5ms 仍能拦住数量级退化
const PIPE_US = 1500;
// 事件分发 (60 个监听) 平时 20 到 35µs, 保持原来的 500µs
const EVENT_US = 500;

function many() {
  const defs: Record<string, unknown> = {};
  const rows = [];
  let heard = 0;
  for (let i = 0; i < N; i++) {
    const id = `p${i}.x`;
    defs[id] = {
      id,
      create: () => ({ i }),
      routes: () => [route("POST", `/api/v1/p${i}`, NEED_OWNER, () => new Response(String(i)))],
      pipes: { [`${id}.r`]: (_s: unknown, v: Record<string, unknown>) => ({ ...v, reason: `${v.reason}.${i}` }) },
      listens: { "core.message": () => void (heard += 1) },
    };
    const after = i ? [`p${i - 1}.x.r`] : [];
    rows.push(row(id, { listens: ["core.message"], contributes: { "push.route": [{ id: `${id}.r`, writes: ["reason"], after }] } }));
  }
  return { ...hub(defs, rows, { [OWNER]: Object.keys(defs) }), heard: () => heard };
}

// 计时取多批里最快的一批: 先预热让 JIT 稳定, 单批被 GC 或并行跑的测试文件抢走 CPU 时不会拉高结果 (#223 偶发失败)
const BATCHES = 5;
const per = (fn: () => void) => {
  const n = ROUNDS / BATCHES;
  for (let i = 0; i < n; i++) fn();
  let best = Infinity;
  for (let b = 0; b < BATCHES; b++) {
    const t = performance.now();
    for (let i = 0; i < n; i++) fn();
    best = Math.min(best, ((performance.now() - t) * 1000) / n);
  }
  return best;
};

test(`可扩展性: ${N} 个插件同时注册, 路由, pipeline 顺序, 事件都对`, async () => {
  const { core, host } = many();
  const routes = host.routes();
  assert.equal(routes.length, N);
  const last = routes[N - 1]!.handler({ core, who: { owner: true }, req: new Request("http://x/", { method: "POST" }), url: new URL("http://x/"), params: [] } as never);
  assert.equal(await (await last).text(), String(N - 1));
  const out = host.pipe("push.route", OWNER, { action: "push", reason: "r" })!;
  assert.equal(out.reason, `r.${[...Array(N).keys()].join(".")}`, "按 after 链排好");
  assert.equal(host.publish(OWNER, "core.message", {}), N);
});

test(`性能: 门控, pipeline (${N} 段), 事件分发都不查库, 单次开销有上限`, async () => {
  const { core, host, kernel, queries } = many();
  const [r] = host.routes();
  const ctx = { core, who: { owner: true }, req: new Request("http://x/"), url: new URL("http://x/"), params: [] } as never;
  await r!.handler(ctx);
  host.pipe("push.route", OWNER, { action: "push", reason: "r" });
  host.publish(OWNER, "core.message", {});
  kernel.check();
  const before = queries();
  const gate = per(() => void host.on("p30.x"));
  const pipe = per(() => void host.pipe("push.route", OWNER, { action: "push", reason: "r" }));
  const pub = per(() => void host.publish(OWNER, "core.message", {}));
  const check = per(() => void kernel.check());
  assert.equal(queries(), before, "热路径 0 次 SQL");
  console.log(`门控 ${gate.toFixed(2)}µs, pipeline ${pipe.toFixed(1)}µs, 事件 ${pub.toFixed(1)}µs, 冲突检查(缓存) ${check.toFixed(2)}µs`);
  assert.ok(gate < GATE_US, `门控 ${gate}µs`);
  assert.ok(pipe < PIPE_US, `pipeline ${pipe}µs`);
  assert.ok(pub < EVENT_US, `事件 ${pub}µs`);
  assert.ok(check < GATE_US, `冲突检查应命中缓存, 实际 ${check}µs`);
});

test("没有插件贡献时, 流水线扩展点几乎零开销", () => {
  const { host } = hub({}, []);
  const pipe = per(() => void host.pipe("message.beforeSend", OWNER, { data: {} }));
  assert.ok(pipe < GATE_US, `空 pipeline ${pipe}µs`);
});
