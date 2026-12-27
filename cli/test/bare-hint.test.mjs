import assert from "node:assert/strict";
import { test } from "node:test";
import { bareHint } from "../src/format.mjs";

// #2063: ctx send 回包 bare (光秃 #号 是本群议题) 时 stderr 提示改写 议题#N; 没有就不出声
test("bareHint: 有号提示改写, 没有不写", () => {
  const out = [];
  const w = process.stderr.write;
  process.stderr.write = (s) => (out.push(String(s)), true);
  try {
    bareHint(undefined);
    bareHint([]);
    bareHint([25784, 8710]);
  } finally {
    process.stderr.write = w;
  }
  assert.equal(out.length, 1);
  assert.match(out[0], /#25784 #8710 是本群议题/);
  assert.match(out[0], /议题#25784 议题#8710/);
});
