// 重取合流自测: node --import tsx client/web/src/ui/cloudagent/gate.check.ts (不进应用包)
import { gated } from "./gate";

let n = 0;
function eq(got: unknown, want: unknown, what: string): void {
  n++;
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`失败: ${what}: ${JSON.stringify(got)}`);
}

const GAP = 50;
let calls = 0;
const load = gated(GAP, async () => {
  calls++;
  await new Promise((r) => setTimeout(r, 10));
  return calls;
});

// 同一刻来 100 个触发: 只取一次, 都拿这次的结果
const burst = await Promise.all(Array.from({ length: 100 }, () => load()));
eq([calls, [...new Set(burst)]], [1, [1]], "同一刻 100 个触发只取 1 次");

// 取着的时候又来 50 个: 合成下一次, 不是 50 次
const first = load();
await new Promise((r) => setTimeout(r, GAP + 5));
const during = await Promise.all([first, ...Array.from({ length: 50 }, () => load())]);
eq([calls, [...new Set(during)]], [3, [2, 3]], "取着时来的 50 个合成 1 次");

// 两次开始至少隔 GAP
const t0 = Date.now();
await load();
await load();
eq(Date.now() - t0 >= GAP, true, "连着两次之间隔够 GAP");

// 一次失败不卡住后面的
let fail = true;
const flaky = gated(0, async () => {
  if (fail) throw new Error("x");
  return "ok";
});
eq(await flaky().catch(() => "err"), "err", "失败照样抛给调用方");
fail = false;
eq(await flaky(), "ok", "失败后下一次照常取");

console.log(`gate: ${n} 项通过`);
