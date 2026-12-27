// #1209: hxaioa ctx receipts 每个桥接 Agent 一行, 末行合计
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { EMPTY, receiptLine, receiptsText, savedText, totalLine } from "../src/ctx-receipts.mjs";

const A = { agent: "c1", name: "Hark", room: "100008", roomName: "大群", turns: 5, receipts: 4, savedMs: 95 * 60_000, live: 1, listeners: [{ id: "ctx:pm", name: "PM", via: "receipt", receipts: 3 }, { id: "u1", name: "HX", via: "receipt", receipts: 1 }, { id: "ctx:w", name: "盯梢", via: "sub", receipts: 0 }] };

test("一行写谁在听, 回执 / 应回执, 漏发, 省下等待, 在线订阅", () => {
  assert.equal(receiptLine(A), "Hark | 群 大群 | 谁在听: PM (3), HX (1), 盯梢 (订阅中) | 回执 4 / 应回执 5 | 省下等待 1 时 35 分 | 在线订阅 1");
  assert.equal(receiptLine({ ...A, missed: [15600] }), "Hark | 群 大群 | 谁在听: PM (3), HX (1), 盯梢 (订阅中) | 回执 4 / 应回执 5 | 漏发 #15600 | 省下等待 1 时 35 分 | 在线订阅 1");
  assert.equal(savedText(30 * 60_000), "30 分");
});

test("合计按人去重", () => {
  assert.equal(totalLine([A, { ...A, agent: "c2", listeners: [A.listeners[0]] }]), "合计 (近 3 天, 回执上线起): 3 个在听, 回执 8 / 应回执 10, 省下等待 3 时 10 分, 在线订阅 2");
});

// #1736: 合计用服务端 totals, 与 Web / 安卓同一份
test("合计用服务端 totals; 没有时才本地加", () => {
  assert.equal(totalLine([], { listeners: 3, receipts: 166, turns: 166, savedMs: 0, live: 0 }), "合计 (近 3 天, 回执上线起): 3 个在听, 回执 166 / 应回执 166, 省下等待 0 分, 在线订阅 0");
});

// #1919: 判定刚上线, 窗口里只剩没判定的回合 (线上 2026-12-26 23:49 UTC 的真数 888); 与协议 / Web / 安卓同一句
test("只剩没判定的回合时空态写明不计, 合计后也写明", () => {
  const only = { since: 0, now: 0, windowMs: 259_200_000, agents: [], totals: { receipts: 0, turns: 0, savedMs: 0, live: 0, listeners: 0, unjudged: 888 } };
  assert.equal(receiptsText(only), "近 3 天的 888 个桥接回合都落定在判定记录上线前, 不计入回执覆盖率; 之后落定的回合才起算。", "部署判定后窗口里全是老回合, 不能说成没有回合");
  assert.equal(receiptsText({ agents: [] }), EMPTY);
  assert.equal(receiptsText({ agents: [], totals: { ...only.totals, unjudged: 0 } }), EMPTY);
  assert.equal(totalLine([], { listeners: 1, receipts: 20, turns: 26, savedMs: 0, live: 0, unjudged: 875 }), "合计 (近 3 天, 回执上线起): 1 个在听, 回执 20 / 应回执 26, 省下等待 0 分, 在线订阅 0, 另有 875 回合落定早于判定记录, 不计");
  const ts = readFileSync(new URL("../../protocol/src/v1/turn-receipt.ts", import.meta.url), "utf8");
  assert.ok(ts.includes("`近 3 天的 ${n} 个桥接回合都落定在判定记录上线前, 不计入回执覆盖率; 之后落定的回合才起算。`"), "空态句与协议 receiptUnjudgedEmptyText 不一致");
  assert.ok(ts.includes("另有 ${n} 回合落定早于判定记录, 不计"), "不计句与协议 receiptUnjudgedText 不一致");
});
