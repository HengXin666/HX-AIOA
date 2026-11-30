import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const P = await import("@hx-aioa/protocol");
const { parseManifest, checkManifest, L2A_PLUGINS, L2A_TENANCY, scopeOfTenancy, tenancyLabel, sameTenancy } = P;
const { SERVER_PLUGINS } = await import("../src/plugins/registry");
const { tenancyDenied, ERR_OWNER_ONLY, ERR_MEMBERS_READ } = await import("../src/plugins/sdk/gate");

// 清单 tenancy (#198): 谁能用, 数据归谁; 格式, 必填, 与服务端代码一致, 运行时拦子号
const base = (over: Record<string, unknown> = {}) => ({
  id: "alice.notes",
  name: "笔记",
  summary: "s",
  version: "1.0.0",
  readme: "README.md",
  prompt: "prompt.md",
  group: { title: "笔记" },
  api: "2",
  engines: { aioa: "^2" },
  clients: ["*"],
  ...over,
});
const parsed = (over: Record<string, unknown>) => typeof parseManifest(base(over));

test("tenancy: 格式与组合", () => {
  assert.equal(parsed({ tenancy: { audience: "all", data: "own" } }), "object");
  assert.equal(parsed({ tenancy: { audience: "owner", data: "own" } }), "object");
  assert.equal(parsed({ server: false, tenancy: { audience: "all", data: "shared", members: "read" } }), "string", "shared 只给服务端插件");
  for (const bad of ["owner", { audience: "x", data: "own" }, { audience: "all", data: "mine" }, { audience: "all", data: "own", members: "read" }, { audience: "all", data: "own", extra: 1 }]) {
    assert.equal(parsed({ tenancy: bad }), "string", JSON.stringify(bad));
  }
  // api 1 的旧清单不能写
  assert.equal(typeof parseManifest({ ...base({ tenancy: { audience: "all", data: "own" } }), api: undefined, engines: undefined, clients: undefined }), "string");
});

test("tenancy: 严格或 --all 时必填, 否则只提示", () => {
  const raw = base();
  assert.ok(checkManifest(raw).warns.some((w) => w.includes("tenancy")));
  assert.equal(checkManifest(raw).errors.length, 0);
  assert.ok(checkManifest(raw, { strict: true }).errors.some((e) => e.includes("tenancy")));
  assert.ok(checkManifest(raw, { all: true }).errors.some((e) => e.includes("tenancy")));
  assert.deepEqual(checkManifest(base({ tenancy: { audience: "all", data: "own" } }), { all: true }).errors, []);
});

test("tenancy: 服务端插件的声明必须与 L2A_TENANCY 一致", () => {
  const todo = base({ id: "hengxin666.todo", server: true, tenancy: { audience: "owner", data: "own" } });
  assert.ok(checkManifest(todo).errors.some((e) => e.includes("服务端代码")));
  assert.deepEqual(checkManifest({ ...todo, tenancy: { audience: "all", data: "own" } }).errors, []);
});

test("tenancy: 宿主 scope 由 L2A_TENANCY 推出, 仓库里的清单与它一致", () => {
  for (const id of L2A_PLUGINS) {
    const t = L2A_TENANCY[id];
    assert.equal(SERVER_PLUGINS[id].scope, scopeOfTenancy(t), `${id}: scope 与 ${tenancyLabel(t)} 不一致`);
  }
  for (const dir of ["hengxin666.todo", "hengxin666.github", "hengxin666.gh"] as const) {
    const m = JSON.parse(readFileSync(new URL(`../../plugins/${dir}/plugin.json`, import.meta.url), "utf8"));
    assert.ok(sameTenancy(m.tenancy, L2A_TENANCY[dir]), `${dir} 清单 tenancy 与代码不一致`);
  }
});

test("tenancy: 运行时拦子号", () => {
  const ctx = (who: Record<string, unknown>, method = "GET") => ({ who, req: new Request("http://x/", { method }) }) as never;
  const member = { owner: false, member: { user: { id: "u2" } } };
  const owner = { owner: true };
  const ownerOnlyT = { audience: "owner", data: "shared" } as const;
  const readT = { audience: "all", data: "shared", members: "read" } as const;
  assert.equal(tenancyDenied(ownerOnlyT, false, ctx(member)), ERR_OWNER_ONLY);
  assert.equal(tenancyDenied(ownerOnlyT, false, ctx(owner, "POST")), null);
  assert.equal(tenancyDenied(readT, false, ctx(member)), null);
  assert.equal(tenancyDenied(readT, false, ctx(member, "PUT")), ERR_MEMBERS_READ);
  assert.equal(tenancyDenied(readT, true, ctx(member, "PUT")), null, "own 路由不受只读限制");
  assert.equal(tenancyDenied({ audience: "all", data: "own" }, false, ctx(member, "POST")), null);
  assert.equal(tenancyDenied(undefined, false, ctx(member, "POST")), null);
});
