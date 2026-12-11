import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { memSql } from "./sql";

const { LOCAL_SOURCE, parsePluginLink } = await import("@hx-aioa/protocol");
const { Market } = await import("../src/plugins/market");
const { importPlugin, dropImport } = await import("../src/plugins/market-import");

const BASE = "https://m.example/plugins";
const RAW = "https://raw.githubusercontent.com/foo/bar/main/plugins/foo.notes";
const real = globalThis.fetch;
const manifest = (id: string, version = "1.0.0", over: Record<string, unknown> = {}) => ({ id, name: "笔记", summary: "记笔记", version, readme: "README.md", prompt: "prompt.md", group: { title: "笔记" }, api: "2", engines: { aioa: "^2" }, ...over });
const files: Record<string, string> = {
  [`${BASE}/index.json`]: JSON.stringify({ plugins: [{ id: "foo.taken", name: "t", summary: "s", version: "1.0.0" }] }),
  [`${RAW}/plugin.json`]: JSON.stringify(manifest("foo.notes", "2.0.0")),
  [`${RAW}/prompt.md`]: "链接里的提示词",
};

afterEach(() => {
  globalThis.fetch = real;
});

function setup(allow?: { source?: string; dev?: true }) {
  globalThis.fetch = (async (u: string) => (files[u] !== undefined ? new Response(files[u], { status: 200 }) : new Response("no", { status: 404 }))) as typeof fetch;
  const market = new Market(BASE, memSql());
  const core = { market, kernel: { get: () => (allow ? { meta: allow } : undefined) } } as never;
  return { market, core };
}

const status = async (p: Promise<unknown>) => p.then(() => 0, (e: { status?: number }) => e.status ?? -1);

test("导入: 粘贴的清单进本地导入源, 详情, 提示词, 摘要都从库里读", async () => {
  const { market, core } = setup();
  const r = await importPlugin(core, "u-admin", { manifest: JSON.stringify(manifest("foo.notes")), prompt: "提示词 v1" });
  assert.equal(r.plugin.version, "1.0.0");
  const hit = (await market.index()).find((p) => p.id === "foo.notes");
  assert.equal(hit?.source, LOCAL_SOURCE);
  assert.equal(hit?.sourceName, "本地导入");
  const local = market.sources().find((s) => s.id === LOCAL_SOURCE);
  assert.ok(local?.local);
  assert.deepEqual(local?.imports?.map((p) => p.id), ["foo.notes"]);
  assert.equal((await market.manifest("foo.notes", "latest")).version, "1.0.0");
  assert.equal(await market.file("foo.notes", "prompt.md"), "提示词 v1");
  assert.equal(await market.file("foo.notes", "README.md"), "");
  assert.match(await market.digest("foo.notes"), /^[0-9a-f]{64}$/);
  assert.equal(await status(market.asset(local!, "foo.notes", "assets/x.png", 10)), 404);
});

test("导入: 同 id 再导入是更新, 版本号必须更大, 文件缓存跟着换", async () => {
  const { market, core } = setup();
  await importPlugin(core, "u-admin", { manifest: manifest("foo.notes"), prompt: "v1" });
  const d1 = await market.digest("foo.notes");
  assert.equal(await status(importPlugin(core, "u-admin", { manifest: manifest("foo.notes"), prompt: "改了" })), 409);
  assert.equal(await status(importPlugin(core, "u-admin", { manifest: manifest("foo.notes", "0.9.0"), prompt: "旧" })), 409);
  const r = await importPlugin(core, "u-admin", { manifest: manifest("foo.notes", "1.1.0"), prompt: "v2" });
  assert.equal(r.previous, "1.0.0");
  assert.equal(await market.file("foo.notes", "prompt.md"), "v2");
  assert.notEqual(await market.digest("foo.notes"), d1);
});

test("导入: 与第三方源同一套约束, 不占别的源, 开发插件与别处放行的 id", async () => {
  const { core } = setup();
  const put = (id: string, over: Record<string, unknown> = {}) => status(importPlugin(core, "u", { manifest: manifest(id, "1.0.0", over), prompt: "p" }));
  assert.equal(await put("hengxin666.notes"), 400);
  assert.equal(await put("notes"), 400);
  assert.equal(await put("foo.srv", { server: true }), 400);
  assert.equal(await put("foo.taken"), 409);
  assert.equal(await status(importPlugin(core, "u", { manifest: "{坏的" })), 400);
  assert.equal(await status(importPlugin(core, "u", {})), 400);
  assert.equal(await status(importPlugin(setup({ dev: true }).core, "u", { manifest: manifest("foo.a"), prompt: "p" })), 409);
  assert.equal(await status(importPlugin(setup({ source: "other" }).core, "u", { manifest: manifest("foo.a"), prompt: "p" })), 409);
  assert.equal(await status(importPlugin(setup({ source: LOCAL_SOURCE }).core, "u", { manifest: manifest("foo.a"), prompt: "p" })), 0);
});

test("导入: 从 GitHub 目录链接读清单与提示词, 没有介绍就空; 移除后本地源消失", async () => {
  const { market, core } = setup();
  const r = await importPlugin(core, "u", { link: "https://github.com/foo/bar/tree/main/plugins/foo.notes" });
  assert.equal(r.plugin.version, "2.0.0");
  assert.equal(r.plugin.link, "https://github.com/foo/bar/tree/main/plugins/foo.notes");
  assert.equal(await market.file("foo.notes", "prompt.md"), "链接里的提示词");
  assert.equal(market.removeSource(LOCAL_SOURCE), false);
  assert.ok(dropImport(core, "foo.notes"));
  assert.equal(market.sources().some((s) => s.id === LOCAL_SOURCE), false);
  assert.equal(dropImport(core, "foo.notes"), false);
});

test("插件链接: tree / blob / raw / 普通 https, 拒绝 http 与认不出的", () => {
  const raw = "https://raw.githubusercontent.com/foo/bar/main/p/foo.x";
  assert.deepEqual(parsePluginLink("https://github.com/foo/bar/tree/main/p/foo.x/"), { manifest: `${raw}/plugin.json`, base: raw });
  assert.deepEqual(parsePluginLink("https://github.com/foo/bar/blob/main/p/foo.x/plugin.json"), { manifest: `${raw}/plugin.json`, base: raw });
  assert.deepEqual(parsePluginLink(`${raw}/plugin.json`), { manifest: `${raw}/plugin.json`, base: raw });
  assert.deepEqual(parsePluginLink("https://example.com/x"), { manifest: "https://example.com/x/plugin.json", base: "https://example.com/x" });
  assert.equal(typeof parsePluginLink("http://example.com/x"), "string");
  assert.equal(typeof parsePluginLink("https://github.com/foo/bar"), "string");
  assert.equal(typeof parsePluginLink("https://github.com/foo/bar/issues/1"), "string");
});
