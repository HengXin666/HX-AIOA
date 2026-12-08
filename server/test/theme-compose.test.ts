import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { composeTheme, type ThemeColors, type ThemeLayers } from "@hx-aioa/protocol";

// 与安卓 ThemeComposeTest 读同一份用例 (#496)
type Case = Omit<ThemeLayers, "base"> & { name: string; want: ThemeColors };
const fx = JSON.parse(readFileSync(new URL("../../protocol/fixtures/theme/compose.json", import.meta.url), "utf8")) as { base: ThemeLayers["base"]; cases: Case[] };

for (const { name, want, ...input } of fx.cases) {
  test(`主题合成: ${name}`, () => assert.deepEqual(composeTheme({ ...input, base: fx.base }), want));
}
