import assert from "node:assert/strict";
import { test } from "node:test";
import { acceptWs, isMainHub } from "../src/bus/hub-bus";

const idOf = (name: string) => ({ name, equals: (o: { name: string }) => o.name === name, toString: () => name }) as unknown as DurableObjectId;
const env = { HUB: { idFromName: (n: string) => idOf(n) } } as unknown as Parameters<typeof isMainHub>[1];
const hostOf = (name: string) => {
  const got: string[][] = [];
  return { id: idOf(name), got, acceptWebSocket: (_ws: WebSocket, tags: string[]) => void got.push(tags) };
};
const ws = {} as WebSocket;

test("#1672 主 Hub 接 WS, tag 原样交给 CF", () => {
  const h = hostOf("main");
  assert.equal(isMainHub(h, env), true);
  assert.equal(acceptWs(h, ws, ["dev", "s:1"]), true);
  assert.deepEqual(h.got, [["dev", "s:1"]]);
});

test("#1672 非 main 实例 (子号 Hub) 接 WS 直接拒, 不交给 CF", () => {
  const h = hostOf("u:42");
  assert.equal(isMainHub(h, env), false);
  assert.equal(acceptWs(h, ws, ["dev"]), false);
  assert.deepEqual(h.got, []);
});

test("#1672 拒接只认判过身份的那个实例, 别的实例不受影响", () => {
  const sub = hostOf("u:7");
  const main = hostOf("main");
  isMainHub(sub, env);
  isMainHub(main, env);
  assert.equal(acceptWs(main, ws, ["dev"]), true);
  assert.equal(acceptWs(sub, ws, ["dev"]), false);
});
