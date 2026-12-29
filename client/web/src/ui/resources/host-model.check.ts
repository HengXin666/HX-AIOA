import { PROBE_VERSION, type HostCard } from "@hx-aioa/protocol";
import { beatsOf, bytes, cpuNote, hostFace, hostSummary, isHot, rateOf, trendOf, uptimeOf, uptimeTone, usageTone, usedOf, type HostVals } from "./host-model";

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

// 主机墙的状态语言 (行 / 卡片 / 表格共用)
const host = (subject: string, info: HostCard["info"], online = true): HostCard => ({ subject, online, seen: now, info });
const cur = host("a", { os: "Ubuntu", pv: PROBE_VERSION });
const stale = host("b", { os: "Debian", pv: PROBE_VERSION - 5 });
const legacy = host("c", { os: "CentOS" });
const blank = host("d", {});
eq(hostFace(cur, true, { cpu: 20, mem: 40, disk: 50 }), { state: "online", probe: { kind: "current", text: `v${PROBE_VERSION}` }, alerts: [] });
eq(hostFace(stale, true, { cpu: 1 }).probe, { kind: "stale", text: `v${PROBE_VERSION - 5} 可更新` });
eq(hostFace(legacy, true, { cpu: 1 }).probe, { kind: "legacy", text: "旧版探针" });
eq(hostFace(blank, true, {}).probe, { kind: "unknown", text: "-" });
eq(hostFace(cur, true, {}).state, "empty");
const off = hostFace(stale, false, { disk: 92.4 });
eq(off.state, "offline");
eq(off.alerts, []);
const hot = hostFace(cur, true, { cpu: 91.5, mem: 74.3, disk: 96.8 });
eq(hot.alerts, [{ field: "cpu", pct: 91.5, tone: "danger" }, { field: "disk", pct: 96.8, tone: "danger" }]);
eq(isHot(hot), true);
const warm = hostFace(cur, true, { cpu: 10, mem: 85, disk: 80 });
eq(warm.alerts, [{ field: "mem", pct: 85, tone: "warning" }, { field: "disk", pct: 80, tone: "warning" }]);
eq(isHot(warm), false);

const vals: Record<string, HostVals> = { a: { cpu: 91, rx: 100, tx: 20 }, b: { cpu: 10, rx: 5, tx: 1 }, c: { disk: 99, rx: 1000, tx: 1000 }, d: {} };
eq(
  hostSummary([cur, stale, legacy, blank], (h) => h.subject !== "c", (h) => vals[h.subject]!),
  { total: 4, online: 3, offline: 1, alerts: 1, stale: 2, rx: 105, tx: 21 },
);
console.log(`host-model.check: ${passed} 项通过`);
