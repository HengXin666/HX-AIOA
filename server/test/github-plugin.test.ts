import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { memKv } from "./github-kv";
import { memSql } from "./sql";

const { BGM_PLUGIN, DRIVE_PLUGIN, GITHUB_PLUGIN, HOSTS_PLUGIN, MAIL_PLUGIN, dailyRequests, parseManifest } = await import("@hx-aioa/protocol");
const { AllowStore } = await import("../src/plugins/allow-store");
const { PluginKernel } = await import("../src/plugins/kernel");
const { seedBuiltins, builtinRow } = await import("../src/plugins/builtins");
const { githubOn } = await import("../src/github/gate");
const { PluginHost } = await import("../src/plugins/sdk/host");
const { ROOM, route } = await import("../src/core");
const { GithubStore, githubSchema } = await import("../src/github/store");
const { ActivityStore } = await import("../src/github/activity");

const OWNER = "u-owner";
const raw = JSON.parse(readFileSync(new URL("../../plugins/hengxin666.github/plugin.json", import.meta.url), "utf8"));

function kernel(sql = memSql()) {
  const allow = new AllowStore(sql);
  return { sql, allow, k: new PluginKernel(allow, undefined, () => seedBuiltins(allow, OWNER, 1)) };
}

test("清单: api 2 可以不要 Agent, api 1 仍必须有; 预算按 cron 48 次加自报", () => {
  const m = parseManifest(raw);
  assert.equal(typeof m, "object");
  if (typeof m === "string") return;
  assert.equal(m.agent, undefined);
  assert.equal(dailyRequests(m), 48 + (m.budget?.requestsPerDay ?? 0));
  const { api: _a, engines: _e, permissions: _p, contributes: _c, budget: _b, ...legacy } = raw;
  assert.match(String(parseManifest(legacy)), /agent\.name/);
  assert.match(String(parseManifest({ ...raw, agent: { name: "" } })), /agent\.name/);
  assert.deepEqual(builtinRow(raw, 1).meta.risky, ["net:api.github.com"]);
});

test("升级迁移: 现有部署视为已放行并为主人启用, 只跑一次", () => {
  const { sql, k } = kernel();
  assert.ok(k.isEnabled(OWNER, GITHUB_PLUGIN));
  assert.equal(k.get(GITHUB_PLUGIN)?.meta.by, "升级迁移");
  assert.ok(k.isEnabled(OWNER, BGM_PLUGIN), "番剧记录入口默认可见 (#1069)");
  k.setEnabled(OWNER, GITHUB_PLUGIN, false);
  k.setEnabled(OWNER, BGM_PLUGIN, false);
  assert.ok(!kernel(sql).k.isEnabled(OWNER, GITHUB_PLUGIN), "停用后重启不被改回");
  assert.ok(!kernel(sql).k.isEnabled(OWNER, BGM_PLUGIN), "番剧记录停用后也不被改回");
  k.revoke(GITHUB_PLUGIN);
  assert.equal(kernel(sql).k.get(GITHUB_PLUGIN), undefined, "撤销后不再补回");
});

test("升级迁移: 旧插件种子照常跑, 已放行的不被覆盖", () => {
  const sql = memSql();
  const allow = new AllowStore(sql);
  const legacy = { ...builtinRow({ ...raw, id: "todo", api: undefined, engines: undefined, permissions: undefined, contributes: undefined, budget: undefined, server: undefined, clients: undefined, builtWith: undefined, tenancy: undefined, agent: { name: "a" } }, 1) };
  const k = new PluginKernel(allow, () => ({ rows: [legacy], uid: OWNER }), () => seedBuiltins(allow, OWNER, 1));
  assert.deepEqual(k.enabledOf(OWNER).sort(), [GITHUB_PLUGIN, BGM_PLUGIN, DRIVE_PLUGIN, HOSTS_PLUGIN, MAIL_PLUGIN, "todo"].sort(), "番剧记录 (#1069), 主机与网盘 (#1359), 邮件 (#1408) 默认放行并启用");

  const sql2 = memSql();
  const a2 = new AllowStore(sql2);
  a2.putAllow({ ...builtinRow(raw, 1), meta: { ...builtinRow(raw, 1).meta, by: "管理员" } });
  a2.markSeeded();
  const k2 = new PluginKernel(a2, undefined, () => seedBuiltins(a2, OWNER, 1));
  assert.equal(k2.get(GITHUB_PLUGIN)?.meta.by, "管理员");
  assert.ok(!k2.isEnabled(OWNER, GITHUB_PLUGIN));
});

test("门控: 按调用者自己的账号启用 (#200), 子号与主人各开各的", async () => {
  const { k } = kernel();
  // 门控由插件宿主统一包: 用一个只有一条路由的假插件代替真实的 GitHub 服务
  const defs = { [GITHUB_PLUGIN]: { id: GITHUB_PLUGIN, create: () => null, routes: () => [route("PUT", "/x", ROOM, () => new Response("ok"))] } };
  const core: Record<string, unknown> = { kernel: k, users: { ownerId: () => OWNER } };
  core.l2a = new PluginHost(defs, {} as never, memSql() as never, {} as never, () => core as never);
  const h = (core.l2a as InstanceType<typeof PluginHost>).routes()[0]!.handler;
  const member = { owner: false, key: { id: "m", userId: "u-other", scopes: [] }, member: { user: { id: "u-other", role: "member" } } };
  const call = (who: unknown) => h({ core, who, req: new Request("http://x/", { method: "PUT", body: "{}" }) } as never);
  assert.ok(githubOn(core) && githubOn(core, OWNER));
  assert.equal((await call({ owner: true })).status, 200);
  assert.equal((await call(member)).status, 404, "子号自己没启用");
  k.setEnabled(OWNER, GITHUB_PLUGIN, false);
  assert.ok(!githubOn(core));
  assert.equal((await call({ owner: true })).status, 404);
  k.setEnabled("u-other", GITHUB_PLUGIN, true);
  assert.ok(githubOn(core) && githubOn(core, "u-other") && !githubOn(core, OWNER), "有账号启用就算开着, 各账号分开");
  assert.equal((await call(member)).status, 200);
  assert.equal((await call({ owner: true })).status, 404);
});

test("清除数据: 清空全部 GitHub 表", () => {
  const sql = memSql();
  githubSchema(sql);
  const s = new GithubStore(sql, memKv().storage);
  const a = new ActivityStore(sql);
  s.saveMeta({ repo: "o/r", url: "u", stars: 1, openIssues: 0, updatedAt: 1 });
  a.add([{ id: "e1", ts: Date.now(), kind: "push", repo: "o/r", title: "t" }]);
  assert.equal(s.clear() + a.clear(), 2);
  assert.deepEqual(s.metas(), []);
});
