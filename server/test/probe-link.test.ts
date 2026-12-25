// 探针连接看门狗 (tools/probe-link.mjs): 握手超时, 连续没有 pong 判死, 判死只一次, stop 后不再触发
import assert from "node:assert/strict";
import { mock, test } from "node:test";
// @ts-expect-error 探针脚本是纯 JS
import { watchLink } from "../../tools/probe-link.mjs";

const CONNECT = 20_000;
const PING = 30_000;

function dog(t: { mock: typeof mock }) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const deaths: string[] = [];
  let pings = 0;
  const d = watchLink({ connectMs: CONNECT, pingMs: PING, maxMissed: 2, ping: () => pings++, dead: (why: string) => deaths.push(why), timers: { setTimeout, clearTimeout, setInterval, clearInterval } });
  return { d, deaths, pings: () => pings, tick: (ms: number) => t.mock.timers.tick(ms) };
}

test("握手没在 connectMs 内完成: 判死一次, 原因带超时", (t) => {
  const { deaths, tick } = dog(t);
  tick(CONNECT - 1);
  assert.equal(deaths.length, 0);
  tick(1);
  tick(10 * PING);
  assert.deepEqual(deaths, ["连接超时 20s"]);
});

test("连上后 pong 一直回: 多少轮都不判死", (t) => {
  const { d, deaths, pings, tick } = dog(t);
  d.opened();
  for (let i = 0; i < 50; i++) {
    d.pong();
    tick(PING);
  }
  assert.equal(deaths.length, 0);
  assert.equal(pings(), 51);
});

test("连上后一个 pong 都没有: maxMissed 轮后判死一次, 之后不再 ping", (t) => {
  const { d, deaths, pings, tick } = dog(t);
  d.opened();
  assert.equal(pings(), 1);
  tick(PING);
  assert.equal(pings(), 2);
  assert.equal(deaths.length, 0);
  tick(PING);
  assert.deepEqual(deaths, ["连续 2 次 ping 没有 pong"]);
  tick(10 * PING);
  assert.equal(deaths.length, 1);
  assert.equal(pings(), 2);
});

test("握手前 stop: 不再超时判死", (t) => {
  const { d, deaths, tick } = dog(t);
  d.stop();
  tick(10 * PING);
  assert.equal(deaths.length, 0);
});

test("连上后 stop: 不再 ping, 也不判死", (t) => {
  const { d, deaths, pings, tick } = dog(t);
  d.opened();
  d.stop();
  tick(10 * PING);
  assert.equal(deaths.length, 0);
  assert.equal(pings(), 1);
});

test("pong 把没回的次数清零; 外部 fail 也只判死一次", (t) => {
  const { d, deaths, tick } = dog(t);
  d.opened();
  tick(PING);
  d.pong();
  tick(2 * PING);
  assert.equal(deaths.length, 0, "回过 pong 后重新数, 两轮 ping 都还没判死");
  tick(PING);
  assert.equal(deaths.length, 1);
  d.fail("close 1006");
  assert.equal(deaths.length, 1);
});
