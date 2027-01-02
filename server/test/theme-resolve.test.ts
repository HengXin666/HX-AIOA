import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  AOP_POINTS,
  HX_SEED_DEFAULTS,
  HX_SEED_VERSION,
  SEED_CONTRAST_VAR,
  SEED_FONT_SIZE_VAR,
  SEED_VARS,
  THEME_SEEDS,
  THEME_SEED_DEFAULT,
  UI_THEME_APPLY,
  UI_THEME_RESOLVE,
  applyTheme,
  lockedSemantic,
  modeContrast,
  parseThemeFile,
  resolveTheme,
  type HxTheme,
  type ThemeMode,
  type ThemeResolveIn,
} from "@hx-aioa/protocol";

// 切点 ui.theme.resolve / ui.theme.apply 的 core: 实现; 样例与安卓读同一份 (protocol/fixtures/theme/resolve.json, derive.json)
const FX = new URL("../../protocol/fixtures/theme/", import.meta.url);
const read = (f: string) => JSON.parse(readFileSync(new URL(f, FX), "utf8"));
type Case = { name: string; input: Omit<ThemeResolveIn, "catalog">; want: Record<string, unknown> & { seedsFrom?: "default" } };
const RESOLVE = read("resolve.json") as { themes: Record<string, unknown>; cases: Case[] };
const catalog: Record<string, HxTheme> = Object.fromEntries(
  Object.entries(RESOLVE.themes).map(([id, raw]) => {
    const r = parseThemeFile(raw);
    if ("error" in r) throw new Error(`${id}: ${r.error}`);
    return [id, r.theme];
  }),
);
// 对象只核 want 写出的键 (样例不必抄全 14 个 seed)
const partial = (got: unknown, want: unknown): unknown =>
  want && typeof want === "object" && !Array.isArray(want) && got && typeof got === "object" ? Object.fromEntries(Object.keys(want).map((k) => [k, (got as Record<string, unknown>)[k]])) : got;

for (const c of RESOLVE.cases) {
  test(`resolveTheme 样例: ${c.name}`, () => {
    const r = resolveTheme({ ...c.input, catalog });
    const { seedsFrom, ...want } = c.want;
    if (seedsFrom === "default") assert.deepEqual(r.seeds, THEME_SEED_DEFAULT[c.input.mode]);
    for (const [k, v] of Object.entries(want)) assert.deepEqual(partial(r[k as keyof typeof r], v), v, k);
  });
}

test("core: 默认主题两个模式都对比度达标, 语义色不被锁定", () => {
  for (const mode of ["dark", "light"] as ThemeMode[]) {
    assert.equal(modeContrast({ seeds: THEME_SEED_DEFAULT[mode] }, mode).fails, 0, mode);
    assert.deepEqual(lockedSemantic(THEME_SEED_DEFAULT[mode], mode), [], mode);
  }
});

test("resolveTheme 不改入参, 也不改生成的默认表", () => {
  const before = JSON.stringify([catalog, THEME_SEED_DEFAULT, HX_SEED_DEFAULTS]);
  for (const c of RESOLVE.cases) resolveTheme({ ...c.input, catalog });
  assert.equal(JSON.stringify([catalog, THEME_SEED_DEFAULT, HX_SEED_DEFAULTS]), before);
});

test("applyTheme: 14 个 seed 输入变量 + 对比度 + 字号, 根元素 data-skin=seed 与材质, 模式", () => {
  const r = resolveTheme({ mode: "dark", catalog, pick: { dark: "a.child--child" }, tweak: { contrast: 0.3, size: 13 } });
  const a = applyTheme(r);
  assert.equal(Object.keys(a.vars).length, THEME_SEEDS.length + 2);
  for (const k of THEME_SEEDS) assert.equal(a.vars[SEED_VARS[k]], r.seeds[k]);
  assert.equal(a.vars[SEED_CONTRAST_VAR], "0.3");
  assert.equal(a.vars[SEED_FONT_SIZE_VAR], "13px");
  assert.deepEqual(a.attrs, { "data-skin": "seed", "data-material": "glass", "data-hx-mode": "dark" });
});

test("两个切点登记在 AOP_POINTS, 名字常量与登记表一致", () => {
  for (const id of [UI_THEME_RESOLVE, UI_THEME_APPLY]) {
    const d = (AOP_POINTS as Record<string, { run: string; subject: string; subjectAt?: string }>)[id];
    assert.ok(d, id);
    assert.equal(d.run, "client");
    assert.equal(d.subject, "viewer");
    assert.equal(d.subjectAt, "uid");
  }
});

test("推导样例 derive.json 与生成的 seed 表同出一个 HX-UI 版本, HX-UI 默认与 AIOA 默认 seed 一致", () => {
  const d = read("derive.json") as { hxUi: string; cases: { name: string; mode: ThemeMode; seeds: Record<string, string>; tokens: Record<string, string> }[] };
  assert.equal(d.hxUi, HX_SEED_VERSION);
  const up = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v.toUpperCase()]));
  for (const c of d.cases) {
    const want = c.name.startsWith("HX-UI") ? HX_SEED_DEFAULTS[c.mode] : THEME_SEED_DEFAULT[c.mode];
    assert.deepEqual(up(c.seeds), want, c.name);
    assert.equal(c.tokens.canvas, c.seeds.canvas.toLowerCase(), c.name);
  }
});
