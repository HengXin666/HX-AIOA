// #2350: 回合卡行与 ctx bridges 的回合状态标签, 与协议 ctxTurnTag 同读一份样例
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { bridgeLine } from "../src/ctx-bridges.mjs";
import { line } from "../src/format.mjs";
import { turnTag } from "../src/turn-tag.mjs";

const FIX = JSON.parse(readFileSync(new URL("../../protocol/fixtures/ctx-turn/tags.json", import.meta.url), "utf8"));

test("turnTag 与协议同一份样例", () => {
  for (const c of FIX.cases) assert.equal(turnTag(c.turn, FIX.now), c.tag, c.name);
  assert.equal(turnTag(undefined, FIX.now), "");
});

test("next 的消息行与 bridges 行带同一个回合状态字段", () => {
  const done = FIX.cases.find((c) => c.turn.state === "done");
  const ev = { seq: 9, ts: done.turn.at, source: { id: "ctx:hk", name: "Hark" }, data: { title: "改后版正在实现出图" }, turn: done.turn };
  assert.match(line(ev), /^#9 .* Hark \[已完成 · 23:27 落定\]: 改后版正在实现出图$/);
  const b = { name: "Hark", room: "g1", label: "空闲", lastActive: done.turn.at, gateway: "gw", turn: done.turn };
  assert.match(bridgeLine(b, FIX.now), /Hark \| 群 g1 \| 空闲 \[已完成 · 23:27 落定\] \|/);
});
