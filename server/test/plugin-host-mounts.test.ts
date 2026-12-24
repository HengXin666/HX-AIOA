import assert from "node:assert/strict";
import { test } from "node:test";
import { DRIVE_PLUGIN, GITHUB_PLUGIN, HOSTS_PLUGIN, MOUNTS_POINT, isUiIcon, mountsError, parseManifest } from "@hx-aioa/protocol";
import driveManifest from "../../plugins/hengxin666.drive/plugin.json";
import githubManifest from "../../plugins/hengxin666.github/plugin.json";
import hostsManifest from "../../plugins/hengxin666.hosts/plugin.json";
import { memSql } from "./sql";

// 宿主原生页挂载 (#1359): 清单 host 规则, 只认可信插件, 停用没有, 新内置清单播种
const { AllowStore } = await import("../src/plugins/allow-store");
const { PluginKernel } = await import("../src/plugins/kernel");
const { builtinRow, seedBuiltins } = await import("../src/plugins/builtins");
const { effective } = await import("../src/plugins/allow-common");

const OWNER = "u-owner";
const err = (mounts: unknown[], views: string[] = []) => mountsError("demo.x", mounts, new Set(views), isUiIcon);
const m = (o: Record<string, unknown>) => ({ id: "demo.x.m", slot: "res.nav", title: "主机", ...o });

test("清单: host 与 view 二选一, 原生页要登记过且插槽对得上, 宿主 core 条目插件不能声明", () => {
  assert.equal(err([m({ host: "res.hosts" })]), null);
  assert.match(String(err([m({})])), /view 与 host/);
  assert.match(String(err([m({ host: "res.hosts", view: "demo.x.v" })], ["demo.x.v"])), /view 与 host/);
  assert.match(String(err([m({ host: "res.nope" })])), /没有宿主原生页/);
  assert.match(String(err([m({ host: "res.hosts", slot: "space.page" })])), /只能挂在插槽 res.nav/);
  assert.match(String(err([m({ host: "res.hosts", slot: "app.page" })])), /只能挂在插槽 res.nav/);
  assert.match(String(err([m({ host: "res.cf" })])), /宿主自己的条目/);
  assert.equal(err([m({ slot: "space.action", host: "dispatch.stats" })]), null);
  assert.equal(err([m({ slot: "res.nav", view: "demo.x.v" })], ["demo.x.v"]), null, "通用 view 也能挂 res.nav");
});

test("清单: 只挂原生页的插件不必带服务端代码, 挂 view 的仍要", () => {
  const base = { id: "demo.x", name: "n", summary: "s", version: "1.0.0", readme: "README.md", prompt: "prompt.md", group: { title: "甲" }, api: "2", engines: { aioa: "^2" }, server: false };
  assert.equal(typeof parseManifest({ ...base, contributes: { mounts: [m({ host: "res.hosts" })] } }), "object");
  assert.match(String(parseManifest({ ...base, contributes: { views: [{ id: "demo.x.v" }], mounts: [m({ view: "demo.x.v" })] } })), /server/);
});

test("新内置清单 hosts / drive 与 github 的 res.nav 挂载合法, 能解析成白名单行", () => {
  for (const raw of [hostsManifest, driveManifest, githubManifest]) assert.equal(typeof parseManifest(raw), "object", raw.id);
  const hostsOf = (raw: { contributes: { mounts: { slot: string; host?: string }[] } }) => raw.contributes.mounts.filter((x) => x.slot === "res.nav").map((x) => x.host);
  assert.deepEqual(hostsOf(hostsManifest), ["res.hosts", "res.term", "res.docker"]);
  assert.deepEqual(hostsOf(driveManifest), ["res.drive"]);
  assert.deepEqual(hostsOf(githubManifest), ["res.gh"]);
  assert.equal(builtinRow(hostsManifest, 1).meta.id, HOSTS_PLUGIN);
  assert.equal(builtinRow(driveManifest, 1).meta.id, DRIVE_PLUGIN);
});

test("播种: hosts / drive 放行, 为主人和现有成员启用并打开成员默认启用, 只跑一次", () => {
  const sql = memSql();
  const allow = new AllowStore(sql);
  const old = { has: () => false, remove: () => {}, members: () => [OWNER, "u-m1"] };
  const k = new PluginKernel(allow, undefined, () => seedBuiltins(allow, OWNER, 1, old));
  for (const id of [HOSTS_PLUGIN, DRIVE_PLUGIN]) {
    assert.ok(k.isEnabled(OWNER, id) && k.isEnabled("u-m1", id), id);
    assert.equal(k.get(id)?.meta.defaultOn, true);
  }
  k.setEnabled(OWNER, DRIVE_PLUGIN, false);
  const k2 = new PluginKernel(new AllowStore(sql), undefined, () => seedBuiltins(new AllowStore(sql), OWNER, 1, old));
  assert.ok(!k2.isEnabled(OWNER, DRIVE_PLUGIN), "停用后重启不被改回");
});

function ctxOf(rows: { raw: unknown; source?: string; dev?: true }[], enabled: string[]) {
  const kernel = new PluginKernel(new AllowStore(memSql()));
  for (const r of rows) {
    const row = builtinRow(r.raw, 1);
    kernel.put({ ...row, meta: { ...row.meta, ...(r.source ? { source: r.source } : {}), ...(r.dev ? { dev: true, by: OWNER } : {}) } });
  }
  for (const id of enabled) kernel.setEnabled(OWNER, id, true);
  const core = { kernel, market: { isPrivate: () => false } };
  return { core, url: new URL("https://x/api/v1/plugin-contrib/mounts?client=web&cb=999999"), who: { owner: true } } as never;
}
const hostsIn = (c: never) => effective(c, OWNER, MOUNTS_POINT).flatMap((e) => (e.host ? [e.host] : [])).sort();

test("生效挂载: 官方插件的 host 挂载给, 第三方源与开发插件的丢掉, 停用的插件没有挂载", () => {
  const third = { ...hostsManifest, id: "someone.hosts", contributes: { mounts: hostsManifest.contributes.mounts.map((x) => ({ ...x, id: x.id.replace(HOSTS_PLUGIN, "someone.hosts") })) } };
  const dev = { ...third, id: "dev.hosts", contributes: { mounts: third.contributes.mounts.map((x) => ({ ...x, id: x.id.replace("someone.hosts", "dev.hosts") })) } };
  const c = ctxOf([{ raw: hostsManifest }, { raw: driveManifest }, { raw: third, source: "https://example.com/index.json" }, { raw: dev, dev: true }], [HOSTS_PLUGIN, "someone.hosts", "dev.hosts"]);
  assert.deepEqual(hostsIn(c), ["res.docker", "res.hosts", "res.term"], "只有官方 hosts 的三项; 网盘没启用不给");
  const all = ctxOf([{ raw: hostsManifest }, { raw: driveManifest }, { raw: githubManifest }], [HOSTS_PLUGIN, DRIVE_PLUGIN, GITHUB_PLUGIN]);
  assert.deepEqual(hostsIn(all), ["res.docker", "res.drive", "res.gh", "res.hosts", "res.term"]);
});
