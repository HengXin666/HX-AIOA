import assert from "node:assert/strict";
import { test } from "node:test";
import { memSql } from "./sql";

// 客户端扩展点 (#176): 设置的分层合并与校验, 命令, 组件, 聊天呈现的清单字段
const { parseManifest } = await import("@hx-aioa/protocol");
const { PluginSettings } = await import("../src/plugins/settings");

const decl = [
  { id: "a.x.limit", title: "条数", type: "number" as const, default: 30 },
  { id: "a.x.dark", title: "暗色", type: "boolean" as const },
];

test("设置: 默认值打底, 账号覆盖, null 回到默认, 类型不对与没声明的键拒绝, 账号之间互不影响", () => {
  const s = new PluginSettings(memSql());
  const val = (u: string) => Object.fromEntries(s.items(u, "a.x", decl).map((i) => [i.id, i.value]));
  assert.deepEqual(val("u1"), { "a.x.limit": 30, "a.x.dark": null });
  assert.equal(s.put("u1", "a.x", decl, { "a.x.limit": 5, "a.x.dark": true }), null);
  assert.deepEqual(val("u1"), { "a.x.limit": 5, "a.x.dark": true });
  assert.deepEqual(val("u2"), { "a.x.limit": 30, "a.x.dark": null });
  assert.match(String(s.put("u1", "a.x", decl, { "a.x.limit": "5" })), /number/);
  assert.match(String(s.put("u1", "a.x", decl, { nope: 1 })), /没有设置项/);
  assert.equal(s.put("u1", "a.x", decl, { "a.x.limit": null }), null);
  assert.equal(val("u1")["a.x.limit"], 30);
  assert.equal(s.purge("u1", "a.x"), 1);
  assert.deepEqual(s.items("u1", "a.x", []), [], "没声明设置项不查库");
});

const m = (point: string, c: Record<string, unknown>) =>
  parseManifest({ id: "a.x", name: "n", summary: "s", version: "1.0.0", readme: "README.md", prompt: "prompt.md", group: { title: "t" }, api: "2", engines: { aioa: "^2" }, permissions: point.startsWith("core.") ? ["core.replace"] : [], contributes: { [point]: [{ id: "a.x.c", title: "t", ...c }] } });
const bad = (point: string, c: Record<string, unknown>, re: RegExp) => assert.match(String(m(point, c)), re);
const good = (point: string, c: Record<string, unknown>) => assert.equal(typeof m(point, c), "object", String(m(point, c)));

test("命令: run 三选一 (不写是客户端手写命令); api 只能是本服务端 /api/v1/ 下, open 只能是 https", () => {
  good("commands", { run: { api: "/api/v1/github/sync" } });
  good("commands", { run: { open: "https://example.com/x" } });
  good("commands", { run: { send: "整理一下" } });
  good("commands", {});
  bad("commands", { run: "x" }, /run 要写成/);
  bad("commands", { run: { api: "https://evil.com/x" } }, /api\/v1/);
  bad("commands", { run: { api: "/api/v1/../admin" } }, /api\/v1/);
  bad("commands", { run: { open: "javascript:alert(1)" } }, /https/);
  bad("commands", { run: { api: "/api/v1/x", send: "y" } }, /其中一个/);
});

test("组件: panel 按工作台的规则校验; 设置项要有 title; 聊天呈现只认枚举值", () => {
  good("widgets", { panel: { id: "p", title: "卡", refresh: { mode: "push" }, items: [{ id: "i", type: "value", bind: [{ subject: "s", field: "f" }] }] } });
  bad("widgets", { panel: { id: "p", title: "卡", items: [] } }, /panel 不合法/);
  bad("settings", { title: "" }, /title/);
  good("core.chat.renderer", { density: "compact", bubble: "flat", avatar: false, time: "absolute" });
  bad("core.chat.renderer", { density: "tiny" }, /density/);
});

test("组件: 主人启用后落成插件自己的空间 widgets:<id>, 停用即拆掉; 没有 panel 的 (客户端手写卡片) 不落", async () => {
  const { Spaces } = await import("../src/spaces");
  const { AllowStore } = await import("../src/plugins/allow-store");
  const { PluginKernel } = await import("../src/plugins/kernel");
  const { syncWidgets, widgetSpaceId } = await import("../src/plugins/widgets");
  const kv = new Map<string, unknown>();
  const storage = { get: async (k: string) => kv.get(k), put: async (k: string, v: unknown) => void kv.set(k, v) } as never;
  const kernel = new PluginKernel(new AllowStore(memSql()));
  const panel = { id: "p", title: "卡", refresh: { mode: "push" }, items: [{ id: "i", type: "value", bind: [{ subject: "s", field: "f" }] }] };
  const mf = parseManifest({ id: "a.x", name: "n", summary: "s", version: "1.0.0", readme: "README.md", prompt: "prompt.md", group: { title: "甲" }, api: "2", engines: { aioa: "^2" }, contributes: { widgets: [{ id: "a.x.card", title: "卡", panel }, { id: "a.x.native", title: "手写" }] } });
  if (typeof mf === "string") throw new Error(mf);
  kernel.put({ meta: { id: "a.x", version: "1.0.0", name: "n", by: "o", at: 1 }, manifest: mf, prompt: "" });
  const pushed: unknown[] = [];
  const core = { kernel, spaces: new Spaces(storage), users: { ownerId: () => "o" }, sockets: { toV1Clients: (f: unknown) => pushed.push(f), toV1ClientsBy: () => undefined } } as never;
  await syncWidgets(core, "a.x");
  assert.equal(await (core as { spaces: InstanceType<typeof Spaces> }).spaces.get(widgetSpaceId("a.x")), null, "没启用不落");
  kernel.setEnabled("o", "a.x", true);
  await syncWidgets(core, "a.x");
  const s = await (core as { spaces: InstanceType<typeof Spaces> }).spaces.get(widgetSpaceId("a.x"));
  assert.equal(s?.title, "甲");
  assert.equal(s?.origin, "plugin:a.x");
  assert.deepEqual(s?.panels.map((p) => p.id), ["a.x.card"]);
  kernel.setEnabled("o", "a.x", false);
  await syncWidgets(core, "a.x");
  assert.equal(await (core as { spaces: InstanceType<typeof Spaces> }).spaces.get(widgetSpaceId("a.x")), null);
  assert.ok(pushed.some((f) => (f as { deleted?: boolean }).deleted));
});

test("按端兼容: 带 panel 的组件要的是工作台与组件类型, 不带 panel 的是手写卡片按扩展点算", async () => {
  const { missingCaps } = await import("@hx-aioa/protocol");
  const panel = { id: "p", title: "卡", refresh: { mode: "push" }, items: [{ id: "i", type: "cloud_agent" }] };
  const withPanel = { id: "a.x", contributes: { widgets: [{ id: "a.x.c", panel }] } } as never;
  assert.deepEqual(missingCaps(withPanel, "web", 198), [], "web 198 能画工作台与云 Agent 整页");
  assert.deepEqual(missingCaps(withPanel, "web", 197).map((n) => n.name), ["cloud_agent"]);
  const native = { id: "a.x", contributes: { widgets: [{ id: "a.x.c" }] } } as never;
  assert.deepEqual(missingCaps(native, "web", 999).map((n) => n.name), ["widgets"]);
});
