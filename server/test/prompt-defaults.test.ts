import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { snapshot } from "./prompt-snap";

const SNAP = JSON.parse(readFileSync(new URL("./prompt-defaults.json", import.meta.url), "utf8")) as Record<string, string>;

test("提示词默认正文: 渲染结果与快照逐字一致", () => {
  const now = snapshot();
  assert.deepEqual(Object.keys(now).sort(), Object.keys(SNAP).sort());
  for (const [k, v] of Object.entries(SNAP)) assert.equal(now[k], v, k);
});
