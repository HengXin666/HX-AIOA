import { feedSwipe, feedSwipeFollow, feedWheel, WHEEL_STEP } from "./feed-swipe";

// #853 左右滑: 右滑收回, 左滑下一篇, 上下滚不算, 到最后一篇左滑回弹
const same = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`失败: ${what}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
};
const W = 800;
same(feedSwipe(300, 10, 400, W, true), "close", "往右滑过 22% 收回");
same(feedSwipe(-300, 10, 400, W, true), "next", "往左滑过 22% 下一篇");
same(feedSwipe(-300, 10, 400, W, false), "stay", "最后一篇往左滑回弹");
same(feedSwipe(60, 5, 80, W, true), "close", "快速往右一甩也收回");
same(feedSwipe(30, 2, 20, W, true), "stay", "太短不算");
same(feedSwipe(200, 400, 300, W, true), "stay", "上下滚为主不算");
same(feedSwipeFollow(-90, false), -30, "到头往左阻尼");
same(feedSwipeFollow(90, false), 90, "往右跟手");
same(feedWheel(0, -WHEEL_STEP, true), { acc: 0, go: "close" }, "触控板右滑收回");
same(feedWheel(0, WHEEL_STEP, true), { acc: 0, go: "next" }, "触控板左滑下一篇");
same(feedWheel(0, 50, true), { acc: -50, go: "stay" }, "没滑够累计");
console.log("feed-swipe.check: 通过");
