// 本群在读重读时机 (#23111) 自测: node --import tsx client/web/src/core/ctx-fresh.check.ts (不进应用包)
import { BOTS_STALE_MS, botsStale, wakeOnVisible } from "./ctx-fresh";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}

ok(botsStale(undefined, 0, false), "没读过要读");
// 改前: 读到超过 60 秒且页面在前台, 每次渲染就重读 (每分钟一次); 改后只看漏帧时刻
ok(!botsStale(1_000, 0, true), "读过且之后没漏帧: 再久也不重读");
ok(!botsStale(1_000 + 10 * BOTS_STALE_MS, 0, true), "十分钟前读的也不按时间重读");
ok(botsStale(1_000, 2_000, true), "读完之后漏过帧: 重读一次");
ok(!botsStale(3_000, 2_000, true), "漏帧之后已重读过: 不再读");
ok(!botsStale(undefined, 2_000, true), "读失败占位 (没有 at) 不在这里重读, 由重试入口管");

ok(wakeOnVisible(0, BOTS_STALE_MS, 5) === BOTS_STALE_MS, "后台满一分钟回前台记漏帧");
ok(wakeOnVisible(0, BOTS_STALE_MS - 1, 5) === 5, "后台不满一分钟不记");
ok(wakeOnVisible(undefined, 10 * BOTS_STALE_MS, 5) === 5, "没进过后台不记");

console.log(`ctx-fresh: ${n} 项通过`);
