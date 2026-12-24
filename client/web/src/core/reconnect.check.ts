// 重连抖动与半死判定自测 (#1166): node --import tsx client/web/src/core/reconnect.check.ts (不进应用包)
import { pongLate, withJitter } from "./reconnect";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
ok(withJitter(1000, () => 0) === 1000 && withJitter(1000, () => 1) === 1500, "抖动 0–50%");
for (let i = 0; i < 100; i++) {
  const d = withJitter(4000);
  ok(d >= 4000 && d <= 6000, `抖动范围 ${d}`);
}
ok(!pongLate(0, 0, 999_999), "还没发过 ping 不算半死");
ok(!pongLate(1000, 1200, 1000 + 120_000), "ping 后收到过回音, 节流再久也不算半死");
ok(!pongLate(1000, 900, 1000 + 20_000), "ping 后还没到一个周期");
ok(pongLate(1000, 900, 1000 + 26_000), "ping 后一个周期没回音");
console.log(`reconnect.check: ${n} 条通过`);
