// #1195 旧入口证据: ctx legacy 不用主人令牌读, 每入口一行次数 / key 数 / 连续为 0 天数, role=chat 满 14 天写可下线
import assert from "node:assert/strict";
import { test } from "node:test";
import { legacyLines } from "../src/ctx-legacy.mjs";

const T = Date.UTC(2026, 11, 24, 11, 30);
const zero = (zero, ready = false) => ({ n: 0, keys: 0, zero, ready });

test("每入口一行, role=chat 在前; 按天合计与客户端版本; 满 14 天写可下线", () => {
  const r = {
    days: 14,
    since: T,
    at: T,
    entries: { next: { n: 5, keys: 2, last: T, zero: 0, ready: false }, done: zero(0), trigger: zero(0), ws: zero(14, true) },
    daily: [{ day: "2026-12-24", hits: { next: 5 } }],
    clients: [{ skill: "hx-aioa@13.21", ua: "hxaioa-cli/0.9.35", keys: 2, entries: ["next"] }],
  };
  const lines = legacyLines(r).split("\n");
  assert.match(lines[0], /近 14 天, 计量起点 2026-12-24 11:30 UTC/);
  assert.match(lines[1], /^ {2}role=chat 长连接 \(ws\): 0 次 \/ 0 把 key \| 连续 14 天为 0, 满 14 天可下线$/);
  assert.match(lines[2], /next.*5 次 \/ 2 把 key, 最近 2026-12-24 11:30 UTC \| 连续 0 天为 0 \(下线要 14 天\)/);
  assert.ok(lines.includes("  2026-12-24  next 5"));
  assert.ok(lines.includes("  2 把 key  hx-aioa@13.21 | hxaioa-cli/0.9.35 | next"));
});

test("窗口内没有调用: 按天写没有调用, 不列客户端", () => {
  const r = { days: 14, since: T, at: T, entries: { ws: zero(3), next: zero(3), done: zero(3), trigger: zero(3) }, daily: [], clients: [] };
  const text = legacyLines(r);
  assert.match(text, /按天: 窗口内没有调用/);
  assert.doesNotMatch(text, /客户端/);
});
