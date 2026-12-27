// 探针重启 (远程更新, 崩溃后拉起, 开机) 后接上之前的历史, 否则 24 小时在线率, 心跳条, 指标走势都从零开始
// 低频采样点 (history) 与每分钟的在线记录 (upTicks) 定时写到安装目录的 .state.json (先写临时文件再改名, 写到一半断电也不坏)
// 读回时丢掉超过 24 小时的; 停机的那段按分钟补成 "不在线" 记录, 在线率与心跳条把停机算进去 (远程更新重启只有几秒, 不足一分钟不补)
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const STATE_FILE = ".state.json";
const STATE_V = 1;
const DAY_MS = 24 * 3600_000;

const isPoint = (p) => p && typeof p.ts === "number" && p.values && typeof p.values === "object";
const isTick = (t) => t && typeof t.ts === "number" && typeof t.up === "boolean";

/** 读回上次的状态; 文件没有或坏了返回空的。stepMs 是采样间隔, 停机超过一个间隔就按间隔补 "不在线" */
export function loadState(dir, { now = Date.now(), stepMs, max }) {
  let raw;
  try {
    raw = JSON.parse(readFileSync(join(dir, STATE_FILE), "utf8"));
  } catch {
    return { history: [], upTicks: [], started: null };
  }
  if (raw?.v !== STATE_V) return { history: [], upTicks: [], started: null };
  const from = now - DAY_MS;
  const history = (Array.isArray(raw.history) ? raw.history : []).filter((p) => isPoint(p) && p.ts > from && p.ts <= now).slice(-max);
  const upTicks = (Array.isArray(raw.upTicks) ? raw.upTicks : []).filter((t) => isTick(t) && t.ts > from && t.ts <= now).map((t) => ({ ts: t.ts, up: t.up, rtt: Number(t.rtt) || 0 }));
  const last = upTicks.at(-1)?.ts;
  if (last !== undefined) for (let ts = last + stepMs; ts < now - stepMs / 2 && upTicks.length < max * 2; ts += stepMs) if (ts > from) upTicks.push({ ts, up: false, rtt: 0 });
  const started = typeof raw.started === "number" && raw.started <= now ? Math.max(raw.started, from) : (upTicks[0]?.ts ?? null);
  return { history, upTicks: upTicks.slice(-max), started };
}

/** 落盘; 失败只记日志 (目录只读时历史只在内存里, 不影响探针) */
export function saveState(dir, { history, upTicks, started }) {
  const file = join(dir, STATE_FILE);
  try {
    writeFileSync(`${file}.tmp`, JSON.stringify({ v: STATE_V, at: Date.now(), started, history, upTicks }));
    renameSync(`${file}.tmp`, file);
  } catch (e) {
    console.error(`历史数据没存上: ${e.message}`);
  }
}

// 主机卡定时帧要不要发 (#2095): 主机信息 (开机时刻按分钟比), 在线率, 心跳条都没变, 且离上次发不到 maxMs, 就不发 (每一帧都叫醒主 Hub);
// force (连上, 有人在看) 照发并记下这次
let hostKey = "";
let hostAt = 0;
export function hostDue(f, now, force, maxMs) {
  const key = JSON.stringify([{ ...f.info, bootAt: Math.round((f.info?.bootAt ?? 0) / 60_000) }, f.avail, f.beats]);
  if (!force && key === hostKey && now - hostAt < maxMs) return false;
  hostKey = key;
  hostAt = now;
  return true;
}
