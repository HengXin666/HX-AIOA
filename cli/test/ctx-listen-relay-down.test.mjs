// 副本中途掉线时 ctx listen 改挂休眠 WS, 不再每 55 秒回落主 DO 长轮询 (#23111 续5)
import assert from "node:assert/strict";
import { test } from "node:test";
import { RELAY_RECHECK_MS, wsWhileRelayDown } from "../src/ctx-listen.mjs";

const T0 = 1_000_000;

test("WS 拿到触发: 原样交回", async () => {
  const pk = { cursor: 9 };
  const r = await wsWhileRelayDown({}, {}, Infinity, undefined, async () => ({ packet: pk }), () => T0);
  assert.deepEqual(r, { packet: pk });
});

test("WS 最多挂 RELAY_RECHECK_MS 就回头看副本", async () => {
  let asked;
  const r = await wsWhileRelayDown({}, {}, Infinity, undefined, async (_p, _st, until) => ((asked = until), { timeout: true }), () => T0);
  assert.equal(asked, T0 + RELAY_RECHECK_MS);
  assert.deepEqual(r, { recheck: true });
});

test("总期限比 recheck 早: 挂到总期限, 到点交回 timeout", async () => {
  let t = T0;
  let asked;
  const r = await wsWhileRelayDown({}, {}, T0 + 30_000, undefined, async (_p, _st, until) => ((asked = until), (t = until), { timeout: true }), () => t);
  assert.equal(asked, T0 + 30_000);
  assert.deepEqual(r, { timeout: true });
});

test("WS 也连不上: 交回 fallback 和该长轮询到的时刻, 不空转", async () => {
  const r = await wsWhileRelayDown({}, {}, Infinity, undefined, async () => ({ fallback: true }), () => T0);
  assert.deepEqual(r, { fallback: true, until: T0 + RELAY_RECHECK_MS });
});

test("常驻 follow 回调原样传给 WS", async () => {
  const f = async () => {};
  let got;
  await wsWhileRelayDown({}, {}, Infinity, f, async (_p, _st, _u, follow) => ((got = follow), { timeout: true }), () => T0);
  assert.equal(got, f);
});
