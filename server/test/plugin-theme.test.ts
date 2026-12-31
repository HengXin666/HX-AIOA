import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import {
  MAX_THEMES,
  THEME_SEEDS,
  WALL_MAX_BYTES,
  checkManifest,
  modeContrast,
  parseManifest,
  parseThemeFile,
  resolveThemeAssets,
  seedsFrom3,
  themeAssetPaths,
  themeContrast,
  themePreview,
  themeRuntimeId,
  wallAssetError,
  type HxTheme,
  type ThemeSeeds,
} from "@hx-aioa/protocol";

// 主题插件契约 hxTheme 1: 与安卓 ThemeFileTest 读同一批样例 (protocol/fixtures/theme)
const FX = new URL("../../protocol/fixtures/theme/", import.meta.url);
const read = (f: string) => JSON.parse(readFileSync(new URL(f, FX), "utf8")) as unknown;
type Want = { error: string } | { ignored: string[]; locked: Record<string, string[]>; contrastFails: Record<string, number> };
const EXPECT = (read("expect.json") as { cases: Record<string, Want> }).cases;
const ok = (f: string): HxTheme => {
  const r = parseThemeFile(read(f));
  if ("error" in r) throw new Error(r.error);
  return r.theme;
};

for (const [file, want] of Object.entries(EXPECT)) {
  test(`主题文件样例: ${file}`, () => {
    const r = parseThemeFile(read(file));
    if ("error" in want) return assert.deepEqual(r, { error: want.error });
    assert.ok(!("error" in r), "error" in r ? r.error : "");
    if ("error" in r) return;
    assert.deepEqual(r.ignored, want.ignored);
    for (const [m, list] of Object.entries(want.locked)) assert.deepEqual(r.theme[m as "dark" | "light"]?.locked, list);
    for (const [m, n] of Object.entries(want.contrastFails)) assert.equal(themeContrast(r.theme, m as "dark" | "light")?.fails, n);
  });
}

test("样例名与期望一一对应: ok- 能解析, bad- 报错", () => {
  for (const [f, w] of Object.entries(EXPECT)) assert.equal("error" in w, f.startsWith("bad-"), f);
});

test("规整: 颜色转大写, 默认材质 flat, 壁纸缺省值补齐, 文案去控制字符截断, 只给深色时没有 light", () => {
  const t = ok("ok-dark-only.json");
  assert.equal(t.material, "glass");
  assert.equal(t.light, undefined);
  assert.deepEqual(t.dark.wallpaper, { region: "window", src: "assets/vesper-wall.webp", fit: "cover", position: "center", opacity: 0.9, blur: 4, overlay: "#0B0B0B", overlayOpacity: 0.4 });
  const lenient = ok("ok-ignored.json");
  assert.equal(lenient.name, "宽松");
  assert.equal(lenient.tokens.radius, 24);
  const raw = { hxTheme: 1, id: "x", name: "x".repeat(99), dark: { seeds: Object.fromEntries(THEME_SEEDS.map((k) => [k, "#abcdef"])) } };
  const r = parseThemeFile(raw);
  assert.ok(!("error" in r));
  if ("error" in r) return;
  assert.equal(r.theme.name.length, 40);
  assert.equal(r.theme.material, "flat");
  assert.equal(r.theme.dark.seeds.canvas, "#ABCDEF");
  assert.deepEqual(r.theme.dark.overrides, {});
});

test("extends 只收 <插件 id>--<主题 id>; 非对象与超大文件直接拒", () => {
  const base = read("ok-dark-only.json") as Record<string, unknown>;
  assert.ok(!("error" in parseThemeFile({ ...base, extends: "hengxin666.theme-nord--nord" })));
  assert.match((parseThemeFile({ ...base, extends: "nord" }) as { error: string }).error, /extends/);
  assert.match((parseThemeFile([]) as { error: string }).error, /对象/);
  assert.match((parseThemeFile({ ...base, description: "长".repeat(140_000) }) as { error: string }).error, /KB/);
});

test("对比度: 半透明面先叠在 canvas 上再算, selected 覆盖色参与; 不达标逐对列出", () => {
  const t = ok("ok-low-contrast.json");
  const c = themeContrast(t, "dark")!;
  assert.equal(c.fails, c.pairs.length);
  assert.deepEqual(c.pairs.map((p) => `${p.fg}/${p.bg}`), ["text/canvas", "text/sidebar", "text/sheet", "text/card", "textMuted/sheet", "textMuted/card", "accent/sheet", "accentText/accent"]);
  assert.equal(themeContrast(t, "light"), null);
  const nord = ok("ok-nord.json");
  assert.ok(themeContrast(nord, "dark")!.pairs.some((p) => p.bg === "selected"));
  // 全透明的卡片等于 sheet
  const seeds = { ...nord.dark.seeds, card: "#3B425200" };
  const pair = modeContrast({ seeds }, "dark").pairs.find((p) => p.fg === "text" && p.bg === "card")!;
  const sheet = modeContrast({ seeds }, "dark").pairs.find((p) => p.fg === "text" && p.bg === "sheet")!;
  assert.equal(pair.ratio, sheet.ratio);
});

test("seedsFrom3: 与样例一致, 结果是合法主题, 正文与次要文字都达标; 输入不是 #RRGGBB 返回 null", () => {
  const fx = read("seeds-from3.json") as { cases: { bg: string; fg: string; accent: string; want: ThemeSeeds }[]; bad: string[][] };
  for (const c of fx.cases) {
    const s = seedsFrom3(c.bg, c.fg, c.accent);
    assert.deepEqual(s, c.want, c.bg);
    const mode = c.bg === "#FAFAFA" || c.bg === "#FDF6E3" ? "light" : "dark";
    const r = parseThemeFile({ hxTheme: 1, id: "gen", name: "生成", dark: { seeds: s }, ...(mode === "light" ? { light: { seeds: s } } : {}) });
    assert.ok(!("error" in r));
    const text = modeContrast({ seeds: s! }, mode).pairs.filter((p) => p.fg === "text" || p.fg === "textMuted");
    assert.ok(text.every((p) => p.ok), `${c.bg}: ${JSON.stringify(text.filter((p) => !p.ok))}`);
  }
  for (const [bg, fg, accent] of fx.bad) assert.equal(seedsFrom3(bg!, fg!, accent!), null);
});

test("资源: 预览图与壁纸路径, 按索引 sha256 换成资源代理地址, 缺的列出", () => {
  const t = ok("ok-nord.json");
  assert.deepEqual(themeAssetPaths(t), ["assets/nord-dark.webp", "assets/nord-light.webp"]);
  const sha = "a".repeat(64);
  const r = resolveThemeAssets(t, { id: "hengxin666.theme-nord", version: "1.0.0", assets: { "assets/nord-dark.webp": sha } });
  assert.deepEqual(r.previews, { dark: `/api/v1/plugin-asset/hengxin666.theme-nord/1.0.0/${sha}/nord-dark.webp` });
  assert.deepEqual(r.missing, ["assets/nord-light.webp"]);
  const v = ok("ok-dark-only.json");
  assert.deepEqual(themeAssetPaths(v), ["assets/vesper-wall.webp"]);
  assert.match(resolveThemeAssets(v, { id: "a.b", version: "1.0.0", assets: { "assets/vesper-wall.webp": sha } }).wallpapers.dark!, /vesper-wall\.webp$/);
});

const png = (w: number, h: number, size = 64) => {
  const b = new Uint8Array(size);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  return b;
};

test("壁纸文件: 只收 png / webp / jpeg, ≤600KB, 宽 ≤2560; svg 不收", () => {
  assert.equal(wallAssetError("assets/w.png", png(1920, 1080)), null);
  assert.match(wallAssetError("assets/w.png", png(3000, 1080))!, /2560/);
  assert.match(wallAssetError("assets/w.png", png(1920, 1080, WALL_MAX_BYTES + 1))!, /600KB/);
  assert.match(wallAssetError("assets/w.svg", new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"))!, /png/);
});

test("市场预览: 运行时 id, 模式, seed, 材质与部件标签, 不达标数", () => {
  const p = themePreview("hengxin666.theme-nord", ok("ok-nord.json"));
  assert.equal(p.id, themeRuntimeId("hengxin666.theme-nord", "nord"));
  assert.equal(p.id, "hengxin666.theme-nord--nord");
  assert.deepEqual(p.modes, ["dark", "light"]);
  assert.deepEqual(p.parts, ["colors", "material", "fonts", "syntax"]);
  assert.equal(p.contrastFails, 0);
  assert.deepEqual(themePreview("a.b", ok("ok-dark-only.json")).parts, ["colors", "material", "wallpaper"]);
  assert.equal(themePreview("a.b", ok("ok-low-contrast.json")).contrastFails, 8);
});

const ID = "hengxin666.theme-nord";
const manifest = (extra: Record<string, unknown> = {}) => ({
  id: ID, name: "Nord", summary: "北极冷色主题", version: "1.0.0", readme: "README.md", prompt: "prompt.md", base: true, api: "2",
  engines: { aioa: ">=1" }, kind: "theme", category: ["外观"],
  contributes: { themes: [{ id: `${ID}.nord`, file: "themes/nord.json" }] },
  ...extra,
});
const err = (raw: Record<string, unknown>) => {
  const m = parseManifest(raw);
  return typeof m === "string" ? m : null;
};

test("清单 contributes.themes: id 与文件名对应, 只在 themes/ 下, 不要 core.replace", () => {
  assert.equal(err(manifest()), null);
  assert.match(err(manifest({ contributes: { themes: [{ id: `${ID}.nord`, file: "nord.json" }] } }))!, /themes\/<主题 id>\.json/);
  assert.match(err(manifest({ contributes: { themes: [{ id: `${ID}.nord`, file: "themes/../x.json" }] } }))!, /themes\//);
  assert.match(err(manifest({ contributes: { themes: [{ id: `${ID}.other`, file: "themes/nord.json" }] } }))!, /与文件名对应/);
  const many = Array.from({ length: MAX_THEMES + 1 }, (_, i) => ({ id: `${ID}.t${i}`, file: `themes/t${i}.json` }));
  assert.match(err(manifest({ contributes: { themes: many } }))!, /至多/);
});

test("纯主题插件 kind: theme: 只贡献 themes, 不带服务端代码与 Agent; base 插件的扩展字段也校验", () => {
  assert.match(err(manifest({ kind: "skin" }))!, /kind/);
  assert.match(err(manifest({ contributes: {} }))!, /1 到/);
  assert.match(err(manifest({ contributes: { themes: [{ id: `${ID}.nord`, file: "themes/nord.json" }], commands: [{ id: `${ID}.go`, title: "去" }] } }))!, /只能贡献 themes/);
  assert.match(err(manifest({ agent: { name: "x" } }))!, /Agent/);
  assert.match(err(manifest({ api: "1" }))!, /api/);
  // 普通插件也能顺带 themes
  const { kind: _, ...plain } = manifest();
  assert.equal(err(plain), null);
});

test("core.theme.base 照常可用, 但提示改写成 themes", () => {
  const old = { ...manifest(), kind: undefined, permissions: ["core.replace"], contributes: { "core.theme.base": [{ id: `${ID}.old`, light: { accent: "#1E6FD9" } }] } };
  const r = checkManifest(old);
  assert.ok(r.manifest, r.errors.join("; "));
  assert.ok(r.warns.some((w) => w.includes("改写成 contributes.themes")));
  assert.ok(!checkManifest(manifest()).warns.some((w) => w.includes("改写成")));
});

test("官方主题插件 (T1): 每个都是纯主题插件, 不带 prompt, 严格校验无错, 主题只给深色 14 seed 且对比度全达标", () => {
  const root = new URL("../../plugins/", import.meta.url);
  const dirs = readdirSync(root).filter((d) => d.startsWith("hengxin666.theme-"));
  assert.equal(dirs.length, 8);
  for (const d of dirs) {
    const raw = JSON.parse(readFileSync(new URL(`${d}/plugin.json`, root), "utf8")) as { kind: string; prompt?: string; contributes: { themes: { file: string }[] } };
    const r = checkManifest(raw, { all: true, released: () => true });
    assert.deepEqual(r.errors, [], d);
    assert.equal(raw.kind, "theme", d);
    assert.equal(raw.prompt, undefined, d);
    for (const { file } of raw.contributes.themes) {
      const p = parseThemeFile(JSON.parse(readFileSync(new URL(`${d}/${file}`, root), "utf8")));
      if ("error" in p) throw new Error(`${d}: ${p.error}`);
      assert.deepEqual(Object.keys(p.theme.dark.seeds).sort(), [...THEME_SEEDS].sort(), d);
      assert.equal(p.theme.light, undefined, d);
      assert.equal(themeContrast(p.theme, "dark")!.fails, 0, d);
    }
  }
});
