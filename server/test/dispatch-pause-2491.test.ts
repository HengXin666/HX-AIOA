import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as P from "@hx-aioa/protocol";
import { DISPATCH_PAUSED_TEXT, SETTING_DISPATCH_PAUSED, dispatchPausePatch, dispatchPausedOf } from "@hx-aioa/protocol";

// #2491 两端急停开关: 读设置只认 true, 关掉写 null 删键 (同服务端 pauseSet); 安卓 proto/DispatchPause.kt 的文案与协议逐字一致
const KT = new URL("../../client/android/app/src/proto/kotlin/com/hengxin/aioa/proto/DispatchPause.kt", import.meta.url);
const TEXT_KEYS = ["SETTING_DISPATCH_PAUSED", "DISPATCH_PAUSED_TEXT", "DISPATCH_PAUSE_GROUP", "DISPATCH_PAUSE_LABEL", "DISPATCH_PAUSE_HINT", "DISPATCH_PAUSED_TITLE", "DISPATCH_PAUSED_NOTE", "DISPATCH_RESUME_LABEL", "POINT_DISPATCH_PAUSED", "POINT_DISPATCH_PAUSE_ROW"] as const;

test("急停开关: 只认 true, 关掉写 null", () => {
  assert.equal(dispatchPausedOf({ [SETTING_DISPATCH_PAUSED]: true }), true);
  assert.equal(dispatchPausedOf({ [SETTING_DISPATCH_PAUSED]: "true" }), false);
  assert.equal(dispatchPausedOf({}), false);
  assert.equal(dispatchPausedOf(undefined), false);
  assert.deepEqual(dispatchPausePatch(true), { [SETTING_DISPATCH_PAUSED]: true });
  assert.deepEqual(dispatchPausePatch(false), { [SETTING_DISPATCH_PAUSED]: null });
});

test("急停文案: 安卓与协议逐字一致", () => {
  const src = readFileSync(KT, "utf8");
  const kt = new Map([...src.matchAll(/^const val (\w+) = "(.*)"$/gm)].map((m) => [m[1]!, m[2]!.replaceAll("$DISPATCH_PAUSED_TEXT", DISPATCH_PAUSED_TEXT)]));
  for (const k of TEXT_KEYS) assert.equal(kt.get(k), (P as Record<string, unknown>)[k], `安卓 ${k} 与协议不同`);
});
