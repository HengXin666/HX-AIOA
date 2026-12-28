import { anchoredScroll, clusters, clock, depth, effective, ledger, partAt, probeLabel, ticks, windowFor, zoomStep } from "./bot-timeline";

// #17938: Agent 看板时间轴 (范围, 刻度, 合并相邻, 拖到某刻读值, 锚点缩放), 口径同 Orca timeline.ts 与安卓 BotTimeline.kt
const same = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`失败: ${what}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
};
const H = 3_600_000;
const M = 60_000;
const day0 = Date.UTC(2026, 11, 23, 16); // 北京 12-24 00:00
const now = day0 + 10 * H; // 北京 10:00
same(windowFor("day", now), { from: day0, to: day0 + 24 * H }, "全天 0 到 24 点");
same(windowFor("work", now), { from: day0 + 8 * H, to: day0 + 20 * H }, "工作时段 08 到 20 点");
same(windowFor("3", now), { from: now - 3 * H, to: now + 3 * H }, "近 3h 现在居中");
same(probeLabel(now + 20 * M, now), "未来 10:20", "现在之后写未来");
same(probeLabel(day0 - M, now), "昨日 23:59", "跨日写昨日");
same(clock(now), "10:00", "北京时间");
same(ticks(windowFor("day", now), 600).map((t) => t.label), ["00:00", "04:00", "08:00", "12:00", "16:00", "20:00", "24:00"], "宽 600 刻 6 格, 末尾写 24:00");
same(ticks(windowFor("day", now), 1200).length, 13, "放大后刻得更密");
const p = windowFor("day", now);
// 一天 1440 分钟画在 1440 像素: 1 分钟 1 像素; 间距 3 分钟以内连起来
const parts = [
  { a: day0 + 9 * H, b: day0 + 9 * H + 30 * M },
  { a: day0 + 9 * H + 20 * M, b: day0 + 9 * H + 40 * M },
  { a: day0 + 9 * H + 42 * M, b: day0 + 9 * H + 50 * M },
  { a: day0 + 11 * H, b: day0 + 11 * H + 10 * M },
];
const cs = clusters(parts, p, 1440);
same(cs.length, 2, "重叠与 2 像素的空档并成一块, 远的单独一块");
same(cs[0]!.parts.length, 3, "合并块里留着原始三段");
same(clusters(parts, p, 1440 * 8).length, 3, "放大 8 倍后 2 分钟空档 = 16 像素, 不再合并");
same(effective(parts.slice(0, 2)), 40 * M, "09:00–09:30 加 09:20–09:40 = 40 分钟 (重叠只算一次)");
same(effective(cs[0]!.parts), 48 * M, "合并跨过的空档不计时");
same(partAt(parts, day0 + 11 * H + 5 * M), parts[3], "拖到 11:05 读到那一段");
same(partAt(parts, day0 + 10 * H), undefined, "拖到 10:00 是空闲");
same(clusters([{ a: day0 - H, b: day0 + H }], windowFor("work", now), 600).length, 0, "范围外的段不画");
same(zoomStep(1), 2, "1× 点一下到 2×");
same(zoomStep(4), 1, "4× 点一下还原");
same(anchoredScroll(0, 400, 1, 2, 0.5), 200, "以中点为锚放大 2 倍, 滚到 200");
same(anchoredScroll(0, 400, 1, 2, 0), 0, "以左端为锚, 不动");
// #2181: 并发层与分段卡的账
same(depth(parts, 2).map((l) => [(l.a - day0) / M, (l.b - day0) / M, l.n]), [[560, 570, 2]], "9:20 到 9:30 两段同时在跑");
same(depth(parts).map((l) => l.n), [1, 2, 1, 1, 1], "等我确认轨: 9:20-9:30 叠两层, 其余一层");
same(depth([{ a: 0, b: 10 }, { a: 2, b: 8 }, { a: 4, b: 6 }], 1).map((l) => l.n), [1, 2, 3, 2, 1], "三层叠起来再落下");
same(depth([{ a: 5, b: 5 }]), [], "零长的段不算一层");
same(ledger(cs[0]!), { span: 50 * M, work: 48 * M, idle: 2 * M, multi: 10 * M }, "9:00-9:50: 有效 48 分, 空档 2 分, 并发 10 分");
console.log("bot-timeline.check: 通过");
