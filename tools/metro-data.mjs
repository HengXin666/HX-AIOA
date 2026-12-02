// 深圳地铁静态数据 (#metro): 从 openmetro (MPL-2.0) 拉 cn-shenzhen, 压成插件用的紧凑 JSON。
// 用法: node tools/metro-data.mjs [本地 openmetro data/cn-shenzhen 目录]
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const NET = "cn-shenzhen";
const RAW = `https://raw.githubusercontent.com/Naptie/openmetro/main/data/${NET}`;
const OUT = new URL("../server/src/metro/data/shenzhen.json", import.meta.url);
const FILES = ["network", "lines", "stations", "patterns", "segments", "timetables"];
const MIN = 60;

async function load(dir, name) {
  const text = dir ? await readFile(join(dir, `${name}.json`), "utf8") : await (await fetch(`${RAW}/${name}.json`)).text();
  return JSON.parse(text);
}

// "平均3分" "7分钟" "3分-4分15秒" "4分30秒-10分钟" -> 秒 (区间取中值); 读不出来给 0, 由插件用缺省发车间隔
function headway(s) {
  if (typeof s !== "string") return 0;
  const vals = s.split(/[-~至]/).map((p) => {
    const m = p.match(/(\d+(?:\.\d+)?)\s*分(?:钟)?(?:\s*(\d+)\s*秒)?/);
    const sec = p.match(/^\D*(\d+)\s*秒/);
    if (m) return Number(m[1]) * MIN + Number(m[2] ?? 0);
    return sec ? Number(sec[1]) : NaN;
  });
  const ok = vals.filter((v) => Number.isFinite(v) && v > 0);
  return ok.length ? Math.round(ok.reduce((a, b) => a + b, 0) / ok.length) : 0;
}

const day = (x) => x ?? {};

async function main() {
  const dir = process.argv[2];
  const d = Object.fromEntries(await Promise.all(FILES.map(async (f) => [f, await load(dir, f)])));
  const rec = (f) => d[f].records ?? d[f];
  const lines = rec("lines").filter((l) => l.status === "operating");
  const lineIdx = new Map(lines.map((l, i) => [l.id, i]));
  const stations = rec("stations").filter((s) => s.status !== "closed");
  const stIdx = new Map(stations.map((s, i) => [s.id, i]));
  const segTime = new Map(rec("segments").map((s) => [`${s.from_station_id}|${s.to_station_id}|${s.line_id}`, s.travel_time_seconds]));
  const seg = (a, b, line) => segTime.get(`${a}|${b}|${line}`) ?? segTime.get(`${b}|${a}|${line}`) ?? 2 * MIN;
  const stopSt = (id) => id.replace(/-[^-]+$/, "");
  const patterns = rec("patterns").filter((p) => lineIdx.has(p.line_id)).map((p) => {
    const ids = p.stop_ids.map(stopSt);
    return [lineIdx.get(p.line_id), ids.map((s) => stIdx.get(s)), ids.slice(1).map((s, i) => seg(ids[i], s, p.line_id))];
  });
  const tt = rec("timetables").flatMap((t) => {
    const li = lineIdx.get(t.line_id);
    const si = stIdx.get(t.station_id);
    const di = stIdx.get(stopSt(t.destination_stop_id ?? ""));
    if (li === undefined || si === undefined || di === undefined) return [];
    const wk = day(t.extras?.workday);
    const off = day(t.extras?.dayoff);
    return [[li, si, di, wk.first ?? t.first_train?.[0] ?? "", wk.last ?? t.last_train?.[0] ?? "", off.first ?? t.first_train?.[5] ?? "", off.last ?? t.last_train?.[5] ?? "", headway(wk.headway_peak), headway(wk.headway_offpeak), headway(off.headway_peak), headway(off.headway_offpeak)]];
  });
  const out = {
    v: 1,
    source: `openmetro ${NET} (MPL-2.0, https://github.com/Naptie/openmetro)`,
    at: new Date().toISOString().slice(0, 10),
    transferSec: d.network.routing?.default_transfer_seconds ?? 6 * MIN,
    lines: lines.map((l) => [l.id, l.name, l.color ?? ""]),
    // 没有坐标的站记 null, 只参与算路, 不参与按位置判断
    stations: stations.map((s) => [s.id, s.name, s.location?.lat ?? null, s.location?.lon ?? null]),
    patterns,
    tt,
  };
  await writeFile(OUT, JSON.stringify(out));
  console.log(`线路 ${out.lines.length}, 车站 ${out.stations.length}, 走向 ${patterns.length}, 时刻 ${tt.length}`);
}

await main();
