// 探针历史落盘 (tools/probe-state.mjs): 重启后接上 24 小时内的点与在线记录, 停机按分钟补不在线, 坏文件当空
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { STATE_FILE, loadState, saveState } from "../../tools/probe-state.mjs";

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const NOW = 1_800_000_000_000;
const opt = { now: NOW, stepMs: MIN, max: 1440 };

test("落盘后读回, 丢掉超过 24 小时的, 停机那段补成不在线", () => {
  const dir = mkdtempSync(join(tmpdir(), "probe-state-"));
  const history = [{ ts: NOW - DAY - MIN, values: { cpu: 1 } }, { ts: NOW - 20 * MIN, values: { cpu: 5 } }];
  const upTicks = [{ ts: NOW - DAY - MIN, up: true, rtt: 1 }, { ts: NOW - 12 * MIN, up: true, rtt: 30 }, { ts: NOW - 11 * MIN, up: true, rtt: 30 }];
  saveState(dir, { history, upTicks, started: NOW - 2 * DAY });
  const s = loadState(dir, opt);
  assert.deepEqual(s.history.map((p) => p.ts), [NOW - 20 * MIN]);
  assert.equal(s.upTicks[0].ts, NOW - 12 * MIN);
  const down = s.upTicks.filter((t) => !t.up);
  assert.equal(down.length, 10, "停机 11 分钟: 中间 10 分钟记不在线");
  assert.ok(down.every((t) => t.ts < NOW));
  assert.equal(s.started, NOW - DAY, "开始时间最多往前 24 小时");
});

test("远程更新那几秒不补; 文件没有或坏了当空", () => {
  const dir = mkdtempSync(join(tmpdir(), "probe-state-"));
  assert.deepEqual(loadState(dir, opt), { history: [], upTicks: [], started: null });
  saveState(dir, { history: [], upTicks: [{ ts: NOW - 20_000, up: true, rtt: 0 }], started: NOW - 5 * MIN });
  const s = loadState(dir, opt);
  assert.equal(s.upTicks.length, 1);
  assert.equal(s.started, NOW - 5 * MIN);
  writeFileSync(join(dir, STATE_FILE), "{坏的");
  assert.deepEqual(loadState(dir, opt).upTicks, []);
  writeFileSync(join(dir, STATE_FILE), JSON.stringify({ v: 99, upTicks: [{ ts: NOW, up: true }] }));
  assert.deepEqual(loadState(dir, opt).upTicks, [], "版本不认识也当空");
});
