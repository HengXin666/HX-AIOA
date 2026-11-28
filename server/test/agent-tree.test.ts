import assert from "node:assert/strict";
import { test } from "node:test";

const { parseAgTree, cyclic } = await import("@hx-aioa/protocol");
const { Config } = await import("../src/config");

// Agent GUI 左栏文件夹树 (#126): 设置键 agTree:<主机> 的校验与规整
function fakeStorage() {
  const kv = new Map<string, unknown>();
  return { get: async (k: string) => kv.get(k), put: async (k: string, v: unknown) => void kv.set(k, v), delete: async (k: string) => kv.delete(k) } as unknown as DurableObjectStorage;
}

test("agTree: 形状不对报错, 名字与节点前缀都校验", () => {
  assert.match(String(parseAgTree([])), /对象/);
  assert.match(String(parseAgTree({ x: 1 })), /不认识的键/);
  assert.match(String(parseAgTree({ names: { "s:a": "会话" } })), /f: 或 p:/);
  assert.match(String(parseAgTree({ names: { "f:a": " " } })), /名字/);
  assert.match(String(parseAgTree({ names: { "f:a": "x".repeat(61) } })), /名字/);
  assert.match(String(parseAgTree({ at: { "s:a": ["s:b", 0] } })), /at 的值/);
  assert.match(String(parseAgTree({ at: { "s:a": [null, Number.NaN] } })), /at 的值/);
  assert.match(String(parseAgTree({ pins: ["s:a"] })), /pins/);
});

test("agTree: 缺省补全, 指向已删文件夹与成环的挂回顶层", () => {
  assert.deepEqual(parseAgTree({}), { names: {}, at: {}, pins: [] });
  const t = parseAgTree({
    names: { "f:a": " 前端 ", "f:b": "后端", "p:/w/x": "X 项目" },
    at: { "s:1": ["f:gone", 2], "f:a": ["f:b", 0], "f:b": ["f:a", 1], "s:2": ["p:/w/x", 0], "s:3": ["f:a", 1] },
    pins: ["f:a", "f:a"],
  });
  assert.ok(typeof t !== "string");
  assert.equal(t.names["f:a"], "前端");
  assert.deepEqual(t.at["s:1"], [null, 2]);
  assert.equal(cyclic(t.at, "f:a") || cyclic(t.at, "f:b"), false);
  assert.deepEqual(t.at["s:2"], ["p:/w/x", 0]);
  assert.deepEqual(t.pins, ["f:a"]);
});

test("PATCH settings 的 agTree:<主机>: 校验后存, 缺主机名拒绝, null 删掉", async () => {
  const cfg = new Config(fakeStorage());
  assert.match(String(await cfg.patchSettings({ "agTree:": {} })), /缺主机名/);
  assert.match(String(await cfg.patchSettings({ "agTree:pc": { pins: 1 } })), /^agTree:pc: /);
  const r = await cfg.patchSettings({ "agTree:pc": { names: { "f:a": "工作" }, at: { "s:1": ["f:a", 0] } } });
  assert.deepEqual((r as Record<string, unknown>)["agTree:pc"], { names: { "f:a": "工作" }, at: { "s:1": ["f:a", 0] }, pins: [] });
  const gone = await cfg.patchSettings({ "agTree:pc": null });
  assert.equal("agTree:pc" in (gone as object), false);
});
