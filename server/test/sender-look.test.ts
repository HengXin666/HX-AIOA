import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { hxUiKtSrc } from "../../tools/hx-ui-kt-src.mjs";
import { CHANNEL_GLYPH, SENDER_GLYPH, SENDER_GLYPH_PREFIX, SENDER_ICONS, SENDER_TYPE_GLYPH, senderLook, type SenderLookInput, type SenderLook } from "@hx-aioa/protocol";

// 发送者头像画什么 (#859, 切点 ui.sender.face 的 core:sender-look): 与安卓 SenderLookTest 读同一份样例
const CASES: { name: string; in: SenderLookInput; out: SenderLook }[] = JSON.parse(readFileSync(new URL("../../protocol/fixtures/sender-look/cases.json", import.meta.url), "utf8"));

test("样例: 主人设的图 > 品牌 > 来源图形 > 人形", () => {
  for (const c of CASES) assert.deepEqual(senderLook(c.in), c.out, c.name);
});

test("兜底表里的图形安卓 LucideIcons.kt 都有, 不用机器人", () => {
  const all = [...Object.values(SENDER_GLYPH), ...SENDER_GLYPH_PREFIX.map(([, g]) => g), ...Object.values(SENDER_TYPE_GLYPH), ...Object.values(CHANNEL_GLYPH)];
  // LucideIcons.kt 随 HX-UI-KT 独立成仓 (#1134), 从钉住版本的库源码读, 同 tools/check-kit.ts
  const kt = readFileSync(new URL(`../../${hxUiKtSrc()}/LucideIcons.kt`, import.meta.url), "utf8");
  for (const g of all) assert.ok(SENDER_ICONS.includes(g) && kt.includes(`"${g}"`), `${g} 安卓没有`);
  assert.ok(!all.includes("bot"));
});
