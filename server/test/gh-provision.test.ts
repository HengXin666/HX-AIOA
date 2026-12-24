import assert from "node:assert/strict";
import { test } from "node:test";
import type { CtxProvisionStep, GhRules } from "@hx-aioa/protocol";
import { GH_PROVISION_ASPECTS } from "../src/gh/provision";

// #1212: 开通时 GitHub 那一项; 仓库还没在 GitHub 上建 (令牌看不到) 时按名字预先放行, 主人禁用过的不替他放
function run(rules: GhRules, repos: { repo: string; allowed: boolean }[], check = false, x: { repo?: string; drop?: boolean; prov?: string[] } = {}) {
  const store = {
    r: rules,
    p: x.prov ?? ([] as string[]),
    rules: () => store.r,
    setRules: (r: GhRules) => (store.r = r),
    provisioned: () => store.p,
    markProvisioned: (repo: string, on: boolean) => (store.p = [...store.p.filter((v) => v !== repo), ...(on ? [repo] : [])]),
  };
  const svc = { auth: () => ({ login: "HengXin666" }), repos: async () => repos, store };
  const hub = { of: () => svc } as never;
  const ctx = { core: () => ({ l2a: { on: () => true } }) } as never;
  const jp = { input: { grant: { uid: "u_pa" }, req: { name: "e2e-prov-x", repo: x.repo ?? "HengXin666/e2e-prov-x", ...(check ? { check: true } : {}), ...(x.drop ? { drop: true } : {}) } } } as never;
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

// #1327: 看不到的仓库只按授权账号本人名下预先放行并记账; drop 只收开通放的
test("仓库还没建且不在授权账号名下: 不按名字预先放行", async () => {
  const r = run({}, [], false, { repo: "someone/e2e-prov-x" });
  const s = await r.step();
  assert.equal(s.ok, false);
  assert.match(s.note, /不在授权账号 HengXin666 名下/);
  assert.equal(r.store.r.repos, undefined);
});

test("开通放的记账; drop 收回开通放的, 接入人自己加的不动", async () => {
  const r = run({}, []);
  await r.step();
  assert.deepEqual(r.store.p, ["HengXin666/e2e-prov-x"]);
  const d = run(r.store.r, [], false, { drop: true, prov: r.store.p });
  assert.match((await d.step()).note, /已收回/);
  assert.deepEqual(d.store.r.repos, []);
  assert.deepEqual(d.store.p, []);
  const own = run({ repos: ["HengXin666/e2e-prov-x"] }, [{ repo: "HengXin666/e2e-prov-x", allowed: true }], false, { drop: true });
  assert.match((await own.step()).note, /不是开通加的/);
  assert.deepEqual(own.store.r.repos, ["HengXin666/e2e-prov-x"]);
});

test("drop: 记账之前预先放行的, GitHub 上至今看不到的也收", async () => {
  const d = run({ repos: ["HengXin666/e2e-prov-y", "HengXin666/real"] }, [{ repo: "HengXin666/real", allowed: true }], false, { repo: "HengXin666/e2e-prov-y", drop: true });
  assert.match((await d.step()).note, /已收回/);
  assert.deepEqual(d.store.r.repos, ["HengXin666/real"]);
});
