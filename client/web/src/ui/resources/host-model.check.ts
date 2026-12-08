import { beatsOf, bytes, cpuNote, rateOf, trendOf, uptimeOf, uptimeTone, usageTone, usedOf } from "./host-model";

// 主机详情的读数文字与配色 (#416 #14) 自测: node --import tsx src/ui/resources/host-model.check.ts (不进应用包)
let passed = 0;
function eq(got: unknown, want: unknown): void {
  const a = JSON.stringify(got);
  const b = JSON.stringify(want);
  if (a !== b) throw new Error(`失败: 得到 ${a}, 应为 ${b}`);
  passed++;
}
eq(usageTone(undefined), "muted");
eq(usageTone(79.9), "success");
eq(usageTone(80), "warning");
eq(usageTone(90), "danger");
eq(uptimeTone(99.5), "success");
eq(uptimeTone(97), "warning");
eq(uptimeTone(90), "danger");

eq(bytes(512), "512 B");
eq(bytes(16 * 1024 ** 3), "16.0 GB");
eq(rateOf(undefined), "-");
eq(rateOf(2048), "2.0 MB/s");

eq(usedOf(undefined, 100), { value: "-", total: "", free: "" });
eq(usedOf(42, undefined), { value: "42.0%", total: "", free: "" });
eq(usedOf(25, 16 * 1024 ** 3), { value: "4.0 GB", total: "/ 16.0 GB", free: "还剩 12.0 GB" });

eq(cpuNote(12, 8, 0.6), "空闲 · 8 核 · 负载 0.60");
eq(cpuNote(65), "忙");
eq(cpuNote(95, 4), "高负载 · 4 核");
eq(cpuNote(undefined), "");

const now = Date.UTC(2026, 11, 7, 12);
eq(uptimeOf(now - 8 * 60_000, now), "8 分");
eq(uptimeOf(now - (5 * 60 + 12) * 60_000, now), "5 小时 12 分");
eq(uptimeOf(now - (3 * 24 + 4) * 3_600_000, now), "3 天 4 小时");

eq(trendOf([1, Number.NaN, 2]), null);
eq(trendOf([10, 30, 20]), { last: 20, avg: 20, peak: 30, low: 10 });

const b = beatsOf("ggyrn");
eq(b.cells, ["up", "up", "slow", "down", "none"]);
eq(b.up, 50);
eq(beatsOf("ggr", 99.9).up, 99.9);
eq(beatsOf(undefined).up, undefined);
console.log(`host-model.check: ${passed} 项通过`);
