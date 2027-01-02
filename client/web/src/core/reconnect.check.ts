// 重连抖动, 半死判定, 睡眠唤醒, 新连接补帧宽限自测 (#1166 #2403): node --import tsx client/web/src/core/reconnect.check.ts (不进应用包)
import type { PresenceEntry } from "@hx-aioa/protocol";
import { duePassed, pongLate, RESYNC_GRACE_MS, ResyncGrace, slept, withJitter } from "./reconnect";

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
// 睡眠唤醒 (#2403): 心跳定时器两次之间隔两个周期以上才算睡过, 平常的抖动不算
ok(!slept(0, 999_999), "还没开始走不算");
ok(!slept(1000, 1000 + 25_000) && !slept(1000, 1000 + 50_000), "一两个周期内不算 (后台节流到 1 分钟也不至于每次都探)");
ok(slept(1000, 1000 + 50_001), "隔了两个周期以上: 睡过, 当场探活");
ok(slept(1000, 1000 + 3_600_000), "合盖一小时");
// 新连接补帧宽限 (#2403 Web 实时)
// 假定时器: 记下到点要跑的, 手动拨
const clock: { pending: { fn: () => void; ms: number } | null } = { pending: null };
const later = (fn: () => void, ms: number) => (clock.pending = { fn, ms });
const cancel = () => void (clock.pending = null);

const dropped: string[][] = [];
const g = new ResyncGrace((k) => dropped.push(k), later, cancel);
g.start([]);
ok(!clock.pending, "断线前什么都没有: 不起定时器");
g.start(["100008", "100009", "100010"]);
ok(clock.pending?.ms === RESYNC_GRACE_MS, "welcome 后宽限一会儿再清");
ok(dropped.length === 0, "不当场清 (补帧前卡上不闪 已回复)");
g.heard("100008");
g.heard("100010");
ok(g.waiting().join() === "100009", "补到的不清");
clock.pending!.fn();
ok(dropped.length === 1 && dropped[0]!.join() === "100009", "宽限到点只清没补到的群 (断线期间停下的 Agent 不一直挂着)");
g.start(["a"]);
g.start(["b"]);
ok(g.waiting().join() === "b", "又断又连: 以最新一次 welcome 为准");
g.stop();
ok(!clock.pending && g.waiting().length === 0, "停掉不再清");

// 等回调的截止到点 (#681 本机翻超时): 跨过截止的那次重算要换新对象, 卡头行与胶囊才重画
const e = (due?: number): PresenceEntry => ({ id: "ctx:a", name: "Hark", work: { state: "working", turn: "working", ...(due ? { due } : {}) } });
ok(duePassed([e(1_000)], 500, 1_000), "上次重算后过了截止: 重画");
ok(!duePassed([e(1_000)], 1_000, 2_000), "截止在上次重算前已过 (已重画过): 不再换");
ok(!duePassed([e(3_000)], 500, 2_000), "还没到截止");
ok(!duePassed([e()], 0, 9_999), "没有截止 (盯梢中) 不算");
console.log(`reconnect.check: ${n} 条通过`);
