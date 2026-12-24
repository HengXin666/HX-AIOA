import assert from "node:assert/strict";
import { test } from "node:test";
import type { CtxProvisionStep, GhRules } from "@hx-aioa/protocol";
import { GH_PROVISION_ASPECTS } from "../src/gh/provision";

// #1212: 开通时 GitHub 那一项; 仓库还没在 GitHub 上建 (令牌看不到) 时按名字预先放行, 主人禁用过的不替他放
function run(rules: GhRules, repos: { repo: string; allowed: boolean }[], check = false) {
  const store = { r: rules, rules: () => store.r, setRules: (r: GhRules) => (store.r = r) };
  const svc = { auth: () => ({}), repos: async () => repos, store };
  const hub = { of: () => svc } as never;
  const ctx = { core: () => ({ l2a: { on: () => true } }) } as never;
  const jp = { input: { grant: { uid: "u_pa" }, req: { name: "e2e-prov-x", repo: "HengXin666/e2e-prov-x", ...(check ? { check: true } : {}) } } } as never;
  const advice = GH_PROVISION_ASPECTS["agent.workspace.provision"]!;
  return {
    store,
    step: async () => ((await advice(hub, jp, async () => ({ steps: [] }), ctx)) as { steps: CtxProvisionStep[] }).steps[0]!,
  };
}

test("仓库还没建: 开通时预先放行, check 核到已放行", async () => {
  const r = run({}, []);
  const s = await r.step();
  assert.equal(s.ok, true);
  assert.match(s.note, /已预先放行 HengXin666\/e2e-prov-x/);
  assert.deepEqual(r.store.r.repos, ["HengXin666/e2e-prov-x"]);
  const c = run(r.store.r, [], true);
  assert.equal((await c.step()).ok, true);
});

test("仓库还没建且没放行: check 如实标未配; 主人禁用过的不替他放", async () => {
  assert.equal((await run({}, [], true).step()).ok, false);
  const d = run({ deny: ["HengXin666/e2e-prov-x"] }, []);
  assert.equal((await d.step()).ok, false);
  assert.equal(d.store.r.repos, undefined);
});

test("令牌看得到且没放行: 放行", async () => {
  const r = run({}, [{ repo: "HengXin666/e2e-prov-x", allowed: false }]);
  assert.equal((await r.step()).ok, true);
  assert.deepEqual(r.store.r.repos, ["HengXin666/e2e-prov-x"]);
});
