import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { memSql } from "./sql";

const { SHOT_MAX_BYTES, THEMES_POINT, WALL_MAX_BYTES, parseManifest, themeRuntimeId } = await import("@hx-aioa/protocol");
const { assetHashes, checkThemeIndex, themeFiles } = await import("../../tools/plugin-index");
const { AllowStore } = await import("../src/plugins/allow-store");
const { PluginKernel } = await import("../src/plugins/kernel");
const { assetCap, installedAsset, listedThemes, servedThemes, themeSnapshot } = await import("../src/plugins/themes");

// 主题插件分发 (方案 S1): 索引内嵌主题文件, 市场预览, 放行快照, /plugin-contrib/themes 下发, 资源代理按快照核对与壁纸档
const FX = new URL("../../protocol/fixtures/theme/", import.meta.url);
const NORD = JSON.parse(readFileSync(new URL("ok-nord.json", FX), "utf8")) as Record<string, unknown>;
const ID = "hengxin666.theme-nord";
const FILE = "themes/nord.json";
const SHA = "a".repeat(64);
const WALL = "assets/nord-wall.webp";
const OWNER = "u-owner";

const manifestRaw = (id = ID, over: Record<string, unknown> = {}) => ({
  id, name: "Nord", summary: "北极冷色", version: "1.0.0", readme: "README.md", api: "2", engines: { aioa: ">=1" },
  base: true, kind: "theme", category: ["外观"], clients: ["web", "android"],
  contributes: { themes: [{ id: `${id}.nord`, file: FILE }] }, ...over,
});

function manifest(id = ID, over: Record<string, unknown> = {}) {
  const m = parseManifest(manifestRaw(id, over));
  if (typeof m === "string") throw new Error(m);
  return m;
}

const withWall = () => ({ ...NORD, dark: { ...(NORD.dark as object), wallpaper: { src: WALL, opacity: 0.5 } } });

test("纯主题插件可以不写 prompt, 别的插件照旧必填, 写了照样校验", () => {
  assert.equal(manifest().prompt, undefined);
  assert.match(String(parseManifest({ ...manifestRaw(), kind: undefined, contributes: undefined })), /prompt/);
  assert.match(String(parseManifest({ ...manifestRaw(), prompt: "a.txt" })), /prompt/);
  assert.equal(typeof parseManifest({ ...manifestRaw(), prompt: "prompt.md" }), "object");
});

test("建索引: 主题文件原样内嵌, 预览图与壁纸并进 assets, 内嵌与目录不一致报错", () => {
  const root = mkdtempSync(join(tmpdir(), "aioa-theme-"));
  const dir = join(root, ID);
  mkdirSync(join(dir, "themes"), { recursive: true });
  mkdirSync(join(dir, "assets"));
  writeFileSync(join(dir, FILE), JSON.stringify(withWall()));
  const img = new Uint8Array([1, 2, 3]);
  for (const f of ["nord-dark.webp", "nord-light.webp", "nord-wall.webp"]) writeFileSync(join(dir, "assets", f), img);
  const m = manifest();
  const files = themeFiles(dir, m);
  assert.deepEqual(Object.keys(files), [FILE]);
  const sha = createHash("sha256").update(img).digest("hex");
  assert.deepEqual(assetHashes(dir, m), { "assets/nord-dark.webp": sha, "assets/nord-light.webp": sha, [WALL]: sha });
  const errors: string[] = [];
  checkThemeIndex(root, m, { id: ID, version: "1.0.0", themeFiles: files }, errors);
  assert.deepEqual(errors, []);
  checkThemeIndex(root, m, { id: ID, version: "1.0.0" }, errors);
  assert.ok(errors[0]?.includes("build:index"));
});

const entry = (themes: Record<string, unknown> | undefined, assets: Record<string, string> = { "assets/nord-dark.webp": SHA }) => ({
  src: { id: "official", name: "官方", url: "https://x", link: "https://x", official: true, added: 0 },
  entry: { id: ID, name: "Nord", summary: "s", version: "1.0.0", manifest: manifestRaw(), assets, ...(themes ? { themeFiles: themes } : {}) },
});

test("市场列表: 从内嵌原文算预览 (seed, 材质, 不达标数), 预览图只给登记了 sha256 的; 没内嵌或解析不过的不给", () => {
  const shown = listedThemes(entry({ [FILE]: NORD }) as never).themes!;
  assert.equal(shown.length, 1);
  assert.equal(shown[0]!.id, themeRuntimeId(ID, "nord"));
  assert.deepEqual(shown[0]!.modes, ["dark", "light"]);
  assert.equal(shown[0]!.seeds.dark!.accent, "#88C0D0");
  assert.ok(shown[0]!.previewUrls?.dark?.includes(SHA));
  assert.equal(shown[0]!.previewUrls?.light, undefined);
  assert.deepEqual(listedThemes(entry(undefined) as never), {});
  assert.deepEqual(listedThemes(entry({ [FILE]: { ...NORD, hxTheme: 2 } }) as never), {});
});

function fakeCore(themes: Record<string, unknown> | undefined, files: Record<string, string> = {}) {
  const kernel = new PluginKernel(new AllowStore(memSql()));
  const reads: string[] = [];
  const market = {
    located: async () => entry(themes, { "assets/nord-dark.webp": SHA, [WALL]: SHA }),
    file: async (_id: string, f: string) => {
      reads.push(f);
      if (!(f in files)) throw new Error("404");
      return files[f]!;
    },
  };
  return { core: { kernel, market } as never, kernel, reads };
}

test("放行快照: 优先用索引内嵌的原文 (不拉文件), 没内嵌的读一次文件; 解析不过拒绝放行", async () => {
  const a = fakeCore({ [FILE]: withWall() });
  const snap = await themeSnapshot(a.core, ID, manifest(), true);
  assert.deepEqual(a.reads, []);
  assert.deepEqual(Object.keys(snap.themeFiles!), [FILE]);
  assert.deepEqual(snap.themeAssets, { "assets/nord-dark.webp": SHA, [WALL]: SHA });
  const b = fakeCore(undefined, { [FILE]: JSON.stringify(NORD) });
  assert.ok((await themeSnapshot(b.core, ID, manifest(), false)).themeFiles?.[FILE]);
  assert.deepEqual(b.reads, [FILE]);
  const c = fakeCore({ [FILE]: { ...NORD, dark: { seeds: {} } } });
  await assert.rejects(themeSnapshot(c.core, ID, manifest(), true), /主题文件 themes\/nord.json 有误/);
  assert.deepEqual(await themeSnapshot(c.core, "a.x", manifest(ID, { kind: undefined, contributes: undefined, prompt: "p.md" }), true), {});
});

test("内核: 两个主题插件同时启用都生效 (multiple, 不进单选裁决); /plugin-contrib/themes 补上解析后的主题与代理地址", async () => {
  const { core, kernel } = fakeCore({ [FILE]: withWall() });
  const OTHER = "foo.theme-nord";
  for (const id of [ID, OTHER]) {
    const m = manifest(id);
    const snap = await themeSnapshot(core, ID, m, true);
    kernel.put({ meta: { id, version: "1.0.0", name: id, by: OWNER, at: 1 }, manifest: m, prompt: "", ...snap });
    kernel.setEnabled(OWNER, id, true);
  }
  assert.equal(kernel.check().conflicts.length, 0);
  assert.match(String(kernel.choose(OWNER, THEMES_POINT, ID)), /不是单选/);
  const items = kernel.contributions(OWNER, THEMES_POINT).map((e) => ({ ...e.c, plugin: e.plugin }));
  assert.equal(items.length, 2);
  const served = servedThemes(core, items);
  assert.deepEqual(served.map((s) => s.runtimeId), [themeRuntimeId(ID, "nord"), themeRuntimeId(OTHER, "nord")]);
  assert.equal(served[0]!.theme.dark.wallpaper?.src, WALL);
  assert.ok(served[0]!.assets.wallpapers.dark?.includes(SHA));
  assert.deepEqual(served[0]!.assets.missing, ["assets/nord-light.webp"]);
  kernel.setEnabled(OWNER, OTHER, false);
  assert.equal(servedThemes(core, kernel.contributions(OWNER, THEMES_POINT).map((e) => ({ ...e.c, plugin: e.plugin }))).length, 1);
  assert.equal(servedThemes(core, [{ plugin: "nope", file: FILE }]).length, 0);
});

test("资源代理: 已装版本快照里的图照样放行; 壁纸按壁纸档拉, 其余按截图档", async () => {
  const { core, kernel } = fakeCore({ [FILE]: withWall() });
  const m = manifest();
  kernel.put({ meta: { id: ID, version: "1.0.0", name: ID, by: OWNER, at: 1 }, manifest: m, prompt: "", ...(await themeSnapshot(core, ID, m, true)) });
  assert.equal(installedAsset(core, ID, "1.0.0", WALL, SHA), true);
  assert.equal(installedAsset(core, ID, "0.9.0", WALL, SHA), false);
  assert.equal(installedAsset(core, ID, "1.0.0", WALL, "b".repeat(64)), false);
  const l = entry({ [FILE]: withWall() });
  assert.equal(assetCap(core, l as never, WALL), WALL_MAX_BYTES);
  assert.equal(assetCap(core, l as never, "assets/nord-dark.webp"), SHOT_MAX_BYTES);
});
