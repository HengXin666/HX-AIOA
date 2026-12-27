import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_RELAY_FALLBACK_HEADER } from "@hx-aioa/protocol";
import { shareKey, shareMark } from "../src/ctx/relay-share-mark";

// #2101: 读副本回落能不能跨令牌共用, 先量: 只给回落读的入口名加一段; 有任务群, 议题范围, 别的颁发人, 别的范围, 别的地址都不算可共用

const T0 = 1_800_000_000_000;
const A = { id: "ctx_a", uid: "u1", scope: { kind: "workspace", id: "w:1" } } as const;
const B = { id: "ctx_b", uid: "u1", scope: { kind: "workspace", id: "w:1" } } as const;
const miss = (why = "miss_new") => new Request("https://x/api/v1/ctx/topics/5", { headers: { [CTX_RELAY_FALLBACK_HEADER]: why } });
const url = (q = "format=text&limit=30") => new URL(`https://x/api/v1/ctx/topics/5?${q}`);

test("同颁发人同范围都没任务群, 10 分钟内另一把令牌回落读同一地址: 可共用; 同一把再读不算", () => {
  const t = new Map();
  assert.equal(shareMark(miss(), url(), A, [], null, T0, t), "");
  assert.equal(shareMark(miss(), url("limit=30&format=text"), B, [], null, T0 + 60_000, t), "可共用", "参数顺序不同也是同一地址");
  assert.equal(shareMark(miss(), url(), B, [], null, T0 + 2 * 60_000, t), "", "同一把令牌再读不算");
  assert.equal(shareMark(miss(), url(), A, [], null, T0 + 13 * 60_000, t), "", "超过 10 分钟不算");
});

test("不串群不越权: 别的颁发人, 别的范围, 别的议题, 别的 task, 有任务群, 议题范围令牌都不算可共用", () => {
  const t = new Map();
  shareMark(miss(), url(), A, [], null, T0, t);
  assert.equal(shareMark(miss(), url(), { ...B, uid: "u2" }, [], null, T0 + 1, t), "", "别的颁发人");
  assert.equal(shareMark(miss(), url(), { ...B, scope: { kind: "workspace", id: "w:2" } }, [], null, T0 + 2, t), "", "别的范围");
  assert.equal(shareMark(miss(), new URL("https://x/api/v1/ctx/topics/6?format=text&limit=30"), B, [], null, T0 + 3, t), "", "别的议题");
  assert.equal(shareMark(miss(), url("format=text&limit=30&task=g2"), B, [], null, T0 + 4, t), "", "带 task 的是另一个地址");
  assert.equal(shareMark(miss(), url(), B, ["g1"], null, T0 + 5, t), "有任务群");
  assert.equal(shareMark(miss(), url(), B, [], { topics: new Map(), stream: false }, T0 + 6, t), "", "议题范围令牌");
  assert.notEqual(shareKey(A, url()), shareKey({ ...A, uid: "u2" }, url()));
});

test("不是回落读 (没有回落头或不是 miss_) 不加, 也不记", () => {
  const t = new Map();
  assert.equal(shareMark(new Request("https://x/api/v1/ctx/topics/5"), url(), A, ["g1"], null, T0, t), "");
  assert.equal(shareMark(miss("backoff"), url(), A, [], null, T0, t), "");
  assert.equal(t.size, 0);
});
