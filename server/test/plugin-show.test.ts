import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const { assetError, checkManifest, imageInfo, parseManifest, pluginFacets, pluginMatches, showError, facetHas, assetUrl } = await import("@hx-aioa/protocol");
const { checkAssets, assetHashes } = await import("../../tools/plugin-index");
const { serveAsset, verifyAsset } = await import("../src/plugins/api-asset");
const { showFields, galleryOf } = await import("../src/plugins/show");

// 市场展示 (#203): 清单字段, 图片校验, 索引 sha256, 资源代理核对, 分面与搜索
const ID = "hengxin666.demo";
const base = { id: ID, name: "演示", summary: "一句话", version: "1.0.0", readme: "README.md", prompt: "prompt.md", group: { title: "演示" }, api: "2", engines: { aioa: "^2", android: ">=110" }, clients: ["android"], tenancy: { audience: "all", data: "own" } };

/** 最小 PNG 头: 签名 + IHDR (宽高), 后面补到 size 字节。 */
function png(w: number, h: number, size = 64): Uint8Array {
  const b = new Uint8Array(Math.max(size, 33));
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  return b;
}

function jpeg(w: number, h: number): Uint8Array {
  // SOI, APP0 (长 4), SOF0: 长度, 精度, 高, 宽
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 3, 0, 0, 0, 0]);
}

test("清单展示字段: 分类受控, 标签最多 5 个且每个 ≤12 字, 图片只能在 assets/ 下", () => {
  assert.equal(showError({ category: ["效率"], tags: ["待办"], iconImage: "assets/icon.png", gallery: [{ src: "assets/a.webp", caption: "看板", client: "web" }] }), null);
  assert.match(showError({ category: ["随便"] })!, /category/);
  assert.match(showError({ category: ["效率", "开发", "工具"] })!, /category/);
  assert.match(showError({ tags: ["1", "2", "3", "4", "5", "6"] })!, /tags/);
  assert.match(showError({ tags: ["一二三四五六七八九十一二三"] })!, /tags/);
  assert.match(showError({ tags: ["Todo", "todo"] })!, /重复/);
  assert.match(showError({ iconImage: "https://x.com/a.png" })!, /iconImage/);
  assert.match(showError({ iconImage: "assets/../a.png" })!, /iconImage/);
  assert.match(showError({ gallery: Array.from({ length: 7 }, () => ({ src: "assets/a.png" })) })!, /gallery/);
  assert.match(showError({ gallery: [{ src: "assets/a.png", client: "ios" }] })!, /client/);
  assert.equal(typeof parseManifest({ ...base, category: ["乱写"] }), "string");
});

test("严格校验 (CI --all) 要求写分类, 服务端拉源只提示", () => {
  assert.ok(checkManifest(base, { all: true }).errors.some((e) => e.includes("category")));
  assert.ok(checkManifest({ ...base, category: ["效率"] }, { all: true }).errors.every((e) => !e.includes("category")));
  const loose = checkManifest(base);
  assert.equal(loose.errors.length, 0);
  assert.ok(loose.warns.some((w) => w.includes("category")));
});

test("看文件头认格式与尺寸, 图标要方形小图, 截图宽度有上限", () => {
  assert.deepEqual(imageInfo(png(256, 256)), { format: "png", w: 256, h: 256 });
  assert.deepEqual(imageInfo(jpeg(800, 600)), { format: "jpeg", w: 800, h: 600 });
  assert.equal(imageInfo(new TextEncoder().encode("<svg></svg>")), null);
  assert.equal(assetError("assets/icon.png", png(256, 256), "icon"), null);
  assert.match(assetError("assets/icon.png", png(256, 128), "icon")!, /方形/);
  assert.match(assetError("assets/icon.png", png(256, 256, 70_000), "icon")!, /KB/);
  assert.match(assetError("assets/icon.png", jpeg(256, 256), "icon")!, /png \/ webp/);
  assert.equal(assetError("assets/a.jpg", jpeg(1600, 900), "shot"), null);
  assert.match(assetError("assets/a.jpg", jpeg(1700, 900), "shot")!, /1600/);
});

test("CI: 图片缺失, 不合规, 索引 sha256 不同步都报错", () => {
  const root = mkdtempSync(join(tmpdir(), "aioa-show-"));
  mkdirSync(join(root, ID, "assets"), { recursive: true });
  const icon = png(256, 256);
  writeFileSync(join(root, ID, "assets", "icon.png"), icon);
  const m = parseManifest({ ...base, iconImage: "assets/icon.png", gallery: [{ src: "assets/missing.png" }] });
  assert.notEqual(typeof m, "string");
  const errors: string[] = [];
  const hashes = assetHashes(join(root, ID), m as never);
  assert.equal(hashes["assets/icon.png"], createHash("sha256").update(icon).digest("hex"));
  checkAssets(root, m as never, { id: ID, version: "1.0.0" }, errors);
  assert.ok(errors.some((e) => e.includes("缺少图片 assets/missing.png")));
  assert.ok(errors.some((e) => e.includes("assets (图片 sha256)")));
  const ok: string[] = [];
  const only = parseManifest({ ...base, iconImage: "assets/icon.png" });
  checkAssets(root, only as never, { id: ID, version: "1.0.0", assets: hashes }, ok);
  assert.deepEqual(ok, []);
  const stale: string[] = [];
  checkAssets(root, only as never, { id: ID, version: "1.0.0", assets: { "assets/icon.png": "0".repeat(64) } }, stale);
  assert.equal(stale.length, 1);
});

test("代理核对 sha256: 对不上回 502 不缓存, 对上了给图片类型与长缓存", async () => {
  const icon = png(256, 256);
  const sha = createHash("sha256").update(icon).digest("hex");
  assert.equal(await verifyAsset(icon, sha), "image/png");
  assert.equal(await verifyAsset(icon, "0".repeat(64)), null);
  const l = { src: { id: "official", name: "官方", url: "x", link: "x", added: 0 }, entry: { id: ID, name: "演示", summary: "", version: "1.0.0", assets: { "assets/icon.png": sha } } } as never;
  const good = await serveAsset(l, "assets/icon.png", sha, async () => icon);
  assert.equal(good.status, 200);
  assert.equal(good.headers.get("content-type"), "image/png");
  assert.match(good.headers.get("cache-control")!, /immutable/);
  assert.equal(good.headers.get("x-content-type-options"), "nosniff");
  const tampered = icon.slice();
  tampered[40] = 1;
  assert.equal((await serveAsset(l, "assets/icon.png", sha, async () => tampered)).status, 502);
  assert.equal((await serveAsset(l, "assets/icon.png", sha, async () => Promise.reject(new Error("断网")))).status, 502);
});

test("列表与详情的展示字段: 只给登记了 sha256 的图, 截图按请求方的端排前", () => {
  const sha = "a".repeat(64);
  const manifest = { ...base, category: ["效率"], tags: ["待办"], iconImage: "assets/icon.png", gallery: [{ src: "assets/and.png", client: "android" }, { src: "assets/web.png", client: "web" }, { src: "assets/none.png" }] };
  const l = { src: { id: "official" }, entry: { id: ID, name: "演示", summary: "", version: "1.0.0", manifest, assets: { "assets/icon.png": sha, "assets/and.png": sha, "assets/web.png": sha } } } as never;
  const f = showFields(l);
  assert.equal(f.iconUrl, assetUrl(ID, "1.0.0", "assets/icon.png", sha));
  assert.deepEqual(f.category, ["效率"]);
  const shots = galleryOf(l, "web");
  assert.equal(shots.length, 2);
  assert.equal(shots[0]!.client, "web");
  // 第三方源内嵌的清单格式不对: 整组展示字段不要
  const dirty = { src: { id: "x" }, entry: { id: ID, name: "演示", summary: "", version: "1.0.0", tags: ["ok"], manifest: { category: ["乱写"], iconImage: "assets/icon.png" }, assets: { "assets/icon.png": sha } } } as never;
  assert.equal(showFields(dirty).iconUrl, undefined);
  assert.deepEqual(showFields(dirty).tags, ["ok"]);
});

test("分面从清单推出: 平台, Agent, 服务端, 外部服务; 搜索覆盖名字, 简介, 标签", () => {
  const f = pluginFacets({ clients: ["android", "web"], server: true, permissions: ["data:own", "net:api.github.com", "net:example.com"], optional: { "service:gh.issues": "^1" } });
  assert.deepEqual(f, { platforms: ["android", "web"], agent: false, server: true, external: ["GitHub", "example.com"] });
  assert.deepEqual(pluginFacets({}).platforms, ["android"]);
  assert.deepEqual(pluginFacets({ server: true, permissions: ["net:*"] }).external, ["任意外部地址"]);
  assert.ok(facetHas(pluginFacets({ clients: ["*"] }), "web"));
  assert.ok(!facetHas(pluginFacets({ clients: ["android"] }), "web"));
  assert.equal(pluginFacets({ agent: { name: "a" } }).agent, true);
  const p = { id: ID, name: "待办", summary: "记下要做的事", tags: ["点子"], category: ["效率"] };
  assert.ok(pluginMatches(p, "点子"));
  assert.ok(pluginMatches(p, "要做 效率"));
  assert.ok(pluginMatches(p, "  "));
  assert.ok(!pluginMatches(p, "github"));
});
