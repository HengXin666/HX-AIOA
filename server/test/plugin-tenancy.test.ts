import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { BOB, OWNER, hub, row } from "./sdk-fixture";

const P = await import("@hx-aioa/protocol");
const { parseManifest, checkManifest, L2A_PLUGINS, L2A_TENANCY, PATH_PLUGIN_ENABLED, TENANCY_PER_ACCOUNT, tenancyLabel, sameTenancy, HXOA_PLUGIN, CLOUD_AGENT_PLUGIN, GITHUB_PLUGIN } = P;
const { SERVER_PLUGINS } = await import("../src/plugins/registry");
const { ALLOW_ROUTES } = await import("../src/plugins/api-allow");

// 清单 tenancy (#198, #200): 所有插件一律按账号独享, 只能写 {"audience": "all", "data": "own"}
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
const parsed = (over: Record<string, unknown>) => parseManifest(base(over));

test("tenancy: 只能写按账号独享, 其余写法报错并说明", () => {
  assert.equal(typeof parsed({ tenancy: { audience: "all", data: "own" } }), "object");
  const old = [
    { audience: "owner", data: "own" },
    { audience: "owner", data: "shared" },
    { audience: "all", data: "shared", members: "read" },
    { audience: "all", data: "own", members: "read" },
    { audience: "all", data: "own", extra: 1 },
    "owner",
  ];
  for (const bad of old) {
    const r = parsed({ server: true, tenancy: bad });
    assert.equal(typeof r, "string", JSON.stringify(bad));
    assert.match(String(r), /按账号独享/, "报错说清楚只能怎么写");
  }
  // api 1 的旧清单不能写
  assert.equal(typeof parseManifest({ ...base({ tenancy: { audience: "all", data: "own" } }), api: undefined, engines: undefined, clients: undefined }), "string");
  assert.equal(tenancyLabel(TENANCY_PER_ACCOUNT), "每个账号独享 · 自己启用, 自己配置, 数据归自己");
  assert.equal(tenancyLabel(undefined), "未声明");
});

test("tenancy: 严格或 --all 时必填, 否则只提示", () => {
  const raw = base();
  assert.ok(checkManifest(raw).warns.some((w) => w.includes("tenancy")));
  assert.equal(checkManifest(raw).errors.length, 0);
  assert.ok(checkManifest(raw, { strict: true }).errors.some((e) => e.includes("tenancy")));
  assert.ok(checkManifest(raw, { all: true }).errors.some((e) => e.includes("tenancy")));
  assert.deepEqual(checkManifest(base({ tenancy: { audience: "all", data: "own" }, category: ["工具"] }), { all: true }).errors, []);
});

test("tenancy: 服务端代码全部按账号独享, 仓库里的清单与它一致, 宿主没有部署级 scope", () => {
  for (const id of L2A_PLUGINS) {
    assert.ok(sameTenancy(L2A_TENANCY[id], TENANCY_PER_ACCOUNT), `${id} 必须按账号独享`);
    assert.equal((SERVER_PLUGINS[id] as { scope?: unknown }).scope, undefined, `${id} 不再声明 scope`);
  }
  for (const dir of ["hengxin666.todo", "hengxin666.github", "hengxin666.gh"] as const) {
    const m = JSON.parse(readFileSync(new URL(`../../plugins/${dir}/plugin.json`, import.meta.url), "utf8"));
    assert.ok(sameTenancy(m.tenancy, L2A_TENANCY[dir]), `${dir} 清单 tenancy 与代码不一致`);
  }
});

test("启用: 子号能自己启用每个服务端插件 (含私有源放行的), 开关只影响自己", async () => {
  const defs = Object.fromEntries(L2A_PLUGINS.map((id) => [id, { id, create: () => null }]));
  const rows = L2A_PLUGINS.map((id) => {
    const r = row(id, { tenancy: { audience: "all", data: "own" }, clients: ["*"] });
    return id === HXOA_PLUGIN || id === CLOUD_AGENT_PLUGIN ? { ...r, meta: { ...r.meta, private: true as const } } : r;
  });
  const { core, kernel } = hub(defs, rows, { [OWNER]: [...L2A_PLUGINS] });
  Object.assign(core, { sockets: { clients: () => [], chatSockets: () => [] }, market: { isPrivate: () => false } });
  const enable = ALLOW_ROUTES.find((r) => r.method === "PUT" && r.path === PATH_PLUGIN_ENABLED)!;
  const bob = { owner: false, key: { id: "m", userId: BOB, scopes: [] }, member: { user: { id: BOB, role: "member" } } };
  for (const id of L2A_PLUGINS) {
    const url = new URL(`http://x/api/v1/plugins/${id}/enabled`);
    const r = await enable.handler({ core, who: bob, url, params: enable.re.exec(url.pathname)!.slice(1), req: new Request(url, { method: "PUT" }) } as never);
    assert.equal(r.status, 200, `${id}: ${await r.clone().text()}`);
    assert.ok(kernel.isEnabled(BOB, id));
  }
  kernel.setEnabled(OWNER, GITHUB_PLUGIN, false);
  assert.ok(kernel.isEnabled(BOB, GITHUB_PLUGIN), "主人停用不影响子号");
});
