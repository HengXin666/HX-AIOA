// #1209: hxaioa ctx receipts 每个桥接 Agent 一行, 末行合计
import assert from "node:assert/strict";
import { test } from "node:test";
import { receiptLine, savedText, totalLine } from "../src/ctx-receipts.mjs";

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
