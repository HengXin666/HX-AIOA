import { PROBE_VERSION, type HostCard } from "@hx-aioa/protocol";
import { ipFamily, loadPct, mbpsOf, alertsOf, alertText, beatsOf, bytes, cpuNote, hostFace, hostSummary, isHot, matchFilter, matchQuery, rateOf, sinceOf, sliceRange, sortHosts, spanOf, trendOf, unreportedOf, uptimeOf, uptimeTone, usageTone, usedOf, wallView, type HostVals } from "./host-model";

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
// 红的在前, 同档按读数从高到低 ("磁盘 96.8%  CPU 91.5%")
eq(hot.alerts, [{ field: "disk", value: 96.8, tone: "danger" }, { field: "cpu", value: 91.5, tone: "danger" }]);
eq(hot.alerts.map(alertText), ["磁盘 96.8%", "CPU 91.5%"]);
eq(isHot(hot), true);
const warm = hostFace(cur, true, { cpu: 10, mem: 85, disk: 80 });
eq(warm.alerts, [{ field: "mem", value: 85, tone: "warning" }, { field: "disk", value: 80, tone: "warning" }]);
eq(isHot(warm), false);
// 温度只有一档: 85°C 起红; 黄色告警排在红色之后
eq(alertsOf({ cpu: 82, temp: 84.9 }), [{ field: "cpu", value: 82, tone: "warning" }]);
eq(alertsOf({ cpu: 82, temp: 88 }), [{ field: "temp", value: 88, tone: "danger" }, { field: "cpu", value: 82, tone: "warning" }]);
eq(alertText({ field: "temp", value: 88, tone: "danger" }), "温度 88.0°C");
eq(alertsOf({ cpu: 79.9, mem: undefined, disk: 0 }), []);
// 离线不算告警, 读数再高也只计离线
eq(hostFace(cur, false, { disk: 99 }).alerts, []);

eq(sinceOf(now - 20_000, now), "刚刚");
eq(sinceOf(now - 12 * 60_000, now), "12 分钟");
eq(sinceOf(now - 3 * 3_600_000 - 5 * 60_000, now), "3 小时");
eq(sinceOf(now - 50 * 3_600_000, now), "2 天");

// 汇总: 告警 = 有告警的在线主机 (黄也算), hot = 其中有红的; 旧版 = 可更新 + 早期探针
const vals: Record<string, HostVals> = { a: { cpu: 91, rx: 100, tx: 20 }, b: { cpu: 10, mem: 85, rx: 5, tx: 1 }, c: { disk: 99, rx: 1000, tx: 1000 }, d: {} };
const isOn = (h: HostCard) => h.subject !== "c";
const valOf = (h: HostCard) => vals[h.subject]!;
eq(hostSummary([cur, stale, legacy, blank], isOn, valOf), { total: 4, online: 3, offline: 1, alerts: 2, hot: 1, old: 2, rx: 105, tx: 21 });

// 筛选 / 搜索 / 排序
const fa = hostFace(cur, true, vals.a!);
const fc = hostFace(legacy, false, vals.c!);
eq([matchFilter(fa, "alert"), matchFilter(fa, "offline"), matchFilter(fa, "old"), matchFilter(fa, null)], [true, false, false, true]);
eq([matchFilter(fc, "alert"), matchFilter(fc, "offline"), matchFilter(fc, "old")], [false, true, true]);
const web = host("web-01", { hostname: "web", ip: "10.0.0.12", os: "Ubuntu 24.04", arch: "x64" });
eq([matchQuery(web, ""), matchQuery(web, "WEB"), matchQuery(web, "10.0.0"), matchQuery(web, "ubuntu x64"), matchQuery(web, "debian")], [true, true, true, true, false]);
const rows = [
  { h: host("z", {}), on: true, v: { cpu: 10, mem: 50 } },
  { h: host("a", {}), on: false, v: { cpu: 99 } },
  { h: host("m", {}), on: true, v: { cpu: 80 } },
  { h: host("b", {}), on: true, v: {} },
];
eq(sortHosts(rows, "default").map((r) => r.h.subject), ["z", "a", "m", "b"]);
eq(sortHosts(rows, "cpu").map((r) => r.h.subject), ["m", "z", "b", "a"]);
eq(sortHosts(rows, "mem").map((r) => r.h.subject), ["z", "m", "b", "a"]);
eq(sortHosts(rows, "name").map((r) => r.h.subject), ["a", "b", "m", "z"]);
eq(sortHosts(rows, "cpu", "asc").map((r) => r.h.subject), ["z", "m", "b", "a"]);
eq(sortHosts([{ h: host("old", { bootAt: 1 }), on: true, v: {} }, { h: host("new", { bootAt: 9 }), on: true, v: {} }], "uptime").map((r) => r.h.subject), ["old", "new"]);
eq([ipFamily("10.0.0.1"), ipFamily("2001:db8::1"), ipFamily(undefined)], ["IPv4", "IPv6", null]);
eq([mbpsOf(1280).num, mbpsOf(1280).unit, mbpsOf(10).unit, mbpsOf(undefined).num], ["10.49", "Mbps", "Kbps", "-"]);
eq([loadPct(2, 8), loadPct(20, 8), loadPct(1, undefined)], [25, 100, undefined]);
eq(wallView([cur, stale, legacy, blank], isOn, valOf, { filter: "alert", sort: "cpu", dir: "desc", q: "" }).map((h) => h.subject), ["a", "b"]);
eq(wallView([cur, stale, legacy, blank], isOn, valOf, { filter: "old", sort: "default", dir: "desc", q: "debian" }).map((h) => h.subject), ["b"]);
eq(wallView([cur, stale, legacy, blank], isOn, valOf, { filter: null, sort: "name", dir: "desc", q: "" }).length, 4);

// 走势切片: 以最后一点为终点, 一分钟一格以上, 每格取峰值, 没点的格 null, 早于第一点不画
const M = 60_000;
const T0 = Date.UTC(2026, 11, 28);
const ts = Array.from({ length: 1440 }, (_, i) => T0 + i * M);
const cpu = ts.map((_, i) => (i === 1430 ? 95 : i % 2 ? 20 : 30));
const h1 = sliceRange(ts, cpu, 60 * M);
eq(h1.length, 60);
eq(h1.at(-1)!.t, ts.at(-1));
eq(Math.max(...h1.map((p) => p.v ?? 0)), 95);
const d1 = sliceRange(ts, cpu, 1440 * M);
eq(d1.length, 240);
eq(d1.every((p) => p.v === 30 || p.v === 95), true);
// 中间断了 30 分钟 (探针掉线): 那几格是 null, 不补
const gap = cpu.map((v, i) => (i >= 1400 && i < 1430 ? Number.NaN : v));
eq(sliceRange(ts, gap, 60 * M).filter((p) => p.v === null).length, 30);
// 只有 2 小时的数据时 24 小时只画这 2 小时
eq(sliceRange(ts.slice(-120), cpu.slice(-120), 1440 * M).length, 20);
eq(sliceRange([], [], 60 * M), []);
eq(spanOf(ts.slice(-120), cpu.slice(-120)), 119 * M);
eq(spanOf([1, 2], [Number.NaN, Number.NaN]), 0);

eq(unreportedOf(true), ["累计流量", "swap", "多磁盘", "load5 / load15"]);
eq(unreportedOf(false).at(-1), "温度");
console.log(`host-model.check: ${passed} 项通过`);
