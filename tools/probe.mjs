#!/usr/bin/env node
// 懒更新探针: 平时只低频记本地历史, 服务端下发 demand 后才实时推送。
// 环境变量: AIOA_SERVER (如 https://example.com), AIOA_TOKEN, AIOA_SUBJECT (默认主机名)
// 告警阈值 (probe-alert.mjs): AIOA_ALERT_CPU / AIOA_ALERT_MEM (百分比, 默认 90), AIOA_ALERT_TEMP (摄氏度, 默认 85),
//   AIOA_ALERT_LOAD (每核 1 分钟负载, 默认 2), AIOA_ALERT_SWAP (%, 默认 80), AIOA_ALERT_PSI (内存压力 some avg60 %, 默认 20), 设为 0 关闭;
//   连续 AIOA_ALERT_SUSTAIN 分钟 (默认 3) 才发, 同一项 AIOA_ALERT_COOLDOWN_MIN 分钟 (默认 30) 内不重复, 同一分钟的几项合并一条
// 告警进群 @ 调度方: AIOA_ALERT_CTX_TOKEN (hxc_ 外接令牌, 要 send 权限) + AIOA_ALERT_ROOM (群), AIOA_ALERT_MENTION (账号 id 或 ctx_ 令牌 id, 逗号分隔),
//   可选 AIOA_ALERT_TOPIC (议题), AIOA_ALERT_CTX_SERVER (默认 AIOA_SERVER); 没配就只发到主人的探针会话
// 主机卡片: AIOA_SNAPSHOT_MIN 分钟看一次快照 (默认 10, 没变不发, #2095), AIOA_IP 覆盖显示的 IP
// 终端: AIOA_SHELL=1 才开启 (还要 key 带 probe:shell 权限, App 端每次输入密码), 需要 python3
// Agent GUI: AIOA_AGENT=1 才加载 probe-agent.mjs (还要 key 带 probe:agent), 直连监听 AIOA_AGENT_LISTEN
import os from "node:os";
import { spawn } from "node:child_process";
import { cpSync, existsSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statfsSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { dropSocket, watchLink } from "./probe-link.mjs";

// 与 protocol 的 PROBE_VERSION 同步; 改了探针行为就加一
const PROBE_VERSION = 21;
const HERE = dirname(fileURLToPath(import.meta.url));
const UPDATER = "probe-update.mjs";
// 与 probe-update.mjs 的同名常量一致 (开机保护不能依赖它, 它可能还没下载)
const BOOT_MARK = ".update-boot.json";
const PREV_DIR = ".prev";
// 新版连续这么多次没撑到连上服务端, 换回 .prev/ 里的旧版
const BOOT_TRIES = 3;
// 刚更新的新版: 这么久还没连上就退出 (算一次失败); 连上并稳定这么久才算成功
const BOOT_CONNECT_MS = 90_000;
const BOOT_STABLE_MS = 30_000;
const IDLE_SAMPLE_MS = 60_000;
const HISTORY_POINTS = 1440;
// 历史与在线记录落盘间隔 (退出时也存一次)
const STATE_SAVE_MS = 5 * 60_000;
const PING_MS = 30_000;
// 握手这么久没好, 或连续这么多次 ping 没回 pong, 就当死连接断开重连
const CONNECT_MS = 20_000;
const PING_MISS_MAX = 2;
const RETRY_MIN_MS = 1_000;
const RETRY_MAX_MS = 60_000;
const DEVICE_PREFIX = "probe";
const MEMINFO = "/proc/meminfo";
const THERMAL_DIR = "/sys/class/thermal";
const HWMON_DIR = "/sys/class/hwmon";
// CPU 温度来源, 按优先级: hwmon 驱动名 (Intel coretemp / AMD k10temp, zenpower / 树莓派等 cpu_thermal), 再按 thermal zone 类型; zone0 常是主板 ACPI (二十几度), 只作最后兜底
const CPU_HWMON = ["coretemp", "k10temp", "zenpower", "cpu_thermal", "cpu-thermal", "soc_thermal"];
const CPU_ZONES = ["x86_pkg_temp", "TCPU", "cpu-thermal", "cpu_thermal", "soc-thermal", "soc_thermal", "CPU-therm"];
const CPU_LABEL = /^(Package id|Tctl|Tdie)/;
const NET_DEV = "/proc/net/dev";
const OS_RELEASE = "/etc/os-release";
const ROOT = "/";
const KB = 1024;
const SNAPSHOT_MS = envNumber("AIOA_SNAPSHOT_MIN", 10) * 60_000;
const SEND_PATH = "/api/send";
// 带上自定义 UA, 避免被 CF 的机器人防护拦下
const AGENT_UA = "hx-aioa-agent/1";
const SHELL_ON = process.env.AIOA_SHELL === "1";
const AGENT_ON = process.env.AIOA_AGENT === "1";
// 自检 (#206): 更新时新版先在 .update/ 里这样跑一次, 只加载开机会加载的模块就退出, 过了才换上
if (process.env.AIOA_SELFTEST === "1") {
  await import(`./${UPDATER}`);
  if (SHELL_ON) await import("./probe-term.mjs");
  if (AGENT_ON) await import("./probe-agent.mjs");
  await import("./probe-state.mjs");
  await import("./probe-alert.mjs");
  process.exit(0);
}

// 开机保护: 刚更新过 (有标记) 就记一次启动; 连续失败超过 BOOT_TRIES 次, 把 .prev/ 换回来退出, 守护进程拉起的就是旧版
function bootGuard() {
  const mark = join(HERE, BOOT_MARK);
  if (!existsSync(mark)) return false;
  let m = { tries: 0 };
  try {
    m = JSON.parse(readFileSync(mark, "utf8"));
  } catch {}
  m.tries = (m.tries ?? 0) + 1;
  const prev = join(HERE, PREV_DIR);
  if (m.tries <= BOOT_TRIES || !existsSync(prev)) {
    writeFileSync(mark, JSON.stringify(m));
    return true;
  }
  for (const f of readdirSync(prev)) cpSync(join(prev, f), join(HERE, f));
  rmSync(mark, { force: true });
  console.error(`新版连续 ${BOOT_TRIES} 次没能连上服务端, 已换回更新前的版本`);
  process.exit(1);
}
const justUpdated = bootGuard();
// 新版一直连不上也算失败: 退出让守护进程重试, 次数到了就回退
const bootWatch = justUpdated ? setTimeout(() => (console.error("新版启动后一直没连上服务端"), process.exit(1)), BOOT_CONNECT_MS) : undefined;
function envNumber(name, fallback) {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && process.env[name] !== "" && process.env[name] !== undefined ? v : fallback;
}

const server = process.env.AIOA_SERVER;
const token = process.env.AIOA_TOKEN;
const subject = process.env.AIOA_SUBJECT || os.hostname();
if (!server || !token) {
  console.error("需要环境变量 AIOA_SERVER 和 AIOA_TOKEN");
  process.exit(1);
}

const history = [];
let lastCpu = cpuTimes();
let ws;
let live;
let retry = RETRY_MIN_MS;

function cpuTimes() {
  return os.cpus().reduce(
    (a, c) => {
      const t = c.times;
      a.idle += t.idle;
      a.total += t.user + t.nice + t.sys + t.idle + t.irq;
      return a;
    },
    { idle: 0, total: 0 },
  );
}

function cpuPercent() {
  const now = cpuTimes();
  const total = now.total - lastCpu.total;
  const idle = now.idle - lastCpu.idle;
  lastCpu = now;
  return total > 0 ? round((1 - idle / total) * 100) : 0;
}

function memPercent() {
  try {
    const info = readFileSync(MEMINFO, "utf8");
    const kb = (k) => Number(new RegExp(`^${k}:\\s+(\\d+)`, "m").exec(info)?.[1] ?? 0);
    const total = kb("MemTotal");
    if (total > 0) return round((1 - kb("MemAvailable") / total) * 100);
  } catch {}
  return round((1 - os.freemem() / os.totalmem()) * 100);
}

const readNum = (f) => {
  try {
    const v = Number(readFileSync(f, "utf8"));
    return Number.isFinite(v) && v > 0 ? v / 1000 : undefined;
  } catch {
    return undefined;
  }
};
const readText = (f) => {
  try {
    return readFileSync(f, "utf8").trim();
  } catch {
    return "";
  }
};
const listDir = (d) => {
  try {
    return readdirSync(d);
  } catch {
    return [];
  }
};

// 找一次 CPU 温度文件, 之后每次采样直接读
let tempFile;
function cpuTempFile() {
  for (const want of CPU_HWMON) {
    for (const h of listDir(HWMON_DIR)) {
      const dir = `${HWMON_DIR}/${h}`;
      if (readText(`${dir}/name`) !== want) continue;
      const inputs = listDir(dir)
        .filter((f) => /^temp\d+_input$/.test(f))
        .sort();
      const pkg = inputs.find((f) => CPU_LABEL.test(readText(`${dir}/${f.replace("_input", "_label")}`)));
      const f = pkg ?? inputs[0];
      if (f && readNum(`${dir}/${f}`) !== undefined) return `${dir}/${f}`;
    }
  }
  const zones = listDir(THERMAL_DIR).filter((z) => z.startsWith("thermal_zone"));
  for (const want of CPU_ZONES) {
    const z = zones.find((x) => readText(`${THERMAL_DIR}/${x}/type`) === want);
    if (z && readNum(`${THERMAL_DIR}/${z}/temp`) !== undefined) return `${THERMAL_DIR}/${z}/temp`;
  }
  const z0 = `${THERMAL_DIR}/thermal_zone0/temp`;
  return readNum(z0) !== undefined ? z0 : null;
}

function temperature() {
  if (tempFile === undefined) tempFile = cpuTempFile();
  const v = tempFile ? readNum(tempFile) : undefined;
  return v === undefined ? undefined : round(v);
}

const round = (v) => Math.round(v * 10) / 10;

// 所有非回环网卡的累计字节, 两次采样相减得到速率
function netBytes() {
  try {
    let rx = 0;
    let tx = 0;
    for (const line of readFileSync(NET_DEV, "utf8").split("\n").slice(2)) {
      const [name, rest] = line.split(":");
      if (!rest || name.trim() === "lo") continue;
      const f = rest.trim().split(/\s+/).map(Number);
      rx += f[0];
      tx += f[8];
    }
    return { rx, tx, ts: Date.now() };
  } catch {
    return undefined;
  }
}

let lastNet = netBytes();

function netRate() {
  const now = netBytes();
  const prev = lastNet;
  lastNet = now;
  if (!now || !prev || now.ts <= prev.ts) return undefined;
  const sec = (now.ts - prev.ts) / 1000;
  return { rx: round((now.rx - prev.rx) / KB / sec), tx: round((now.tx - prev.tx) / KB / sec) };
}

function diskPercent() {
  try {
    const s = statfsSync(ROOT);
    return s.blocks > 0 ? round((1 - s.bavail / s.blocks) * 100) : undefined;
  } catch {
    return undefined;
  }
}

function sample() {
  const values = { cpu: cpuPercent(), mem: memPercent(), load: round(os.loadavg()[0]) };
  const temp = temperature();
  if (temp !== undefined) values.temp = temp;
  const disk = diskPercent();
  if (disk !== undefined) values.disk = disk;
  const net = netRate();
  if (net) Object.assign(values, net);
  return { ts: Date.now(), values };
}

function osName() {
  try {
    return /^PRETTY_NAME="?([^"\n]+)/m.exec(readFileSync(OS_RELEASE, "utf8"))?.[1] ?? `${os.type()} ${os.release()}`;
  } catch {
    return `${os.type()} ${os.release()}`;
  }
}

function hostInfo() {
  const lan = Object.values(os.networkInterfaces())
    .flat()
    .find((i) => i && !i.internal && i.family === "IPv4");
  const info = { pv: PROBE_VERSION, hostname: os.hostname(), os: osName(), arch: os.arch(), cores: os.cpus().length, memTotal: os.totalmem(), bootAt: Date.now() - os.uptime() * 1000 };
  if (SHELL_ON) info.shell = true;
  if (agent) info.agent = agent.info();
  const ip = process.env.AIOA_IP || lan?.address;
  if (ip) info.ip = ip;
  try {
    const s = statfsSync(ROOT);
    info.diskTotal = s.blocks * s.bsize;
  } catch {}
  return info;
}

// 24 小时在线率与心跳条: 每分钟记一次 {时间, 是否在线, 最近一次 ping 往返毫秒}
const upTicks = [];
// 有记录的最早时间: 重启后从落盘的状态接上 (probe-state.mjs), 之前的格子才记 n
let started = Date.now();
const BEAT_SLOTS = 60;
const BEAT_SLOT_MS = 24 * 60_000;
const SLOW_RTT_MS = 1500;
let rtt = 0;
let pingAt = 0;
function availability() {
  return upTicks.length ? round((upTicks.filter((t) => t.up).length / upTicks.length) * 100) : 100;
}

// 每格 24 分钟, 共 24 小时: 有一次没连上记 r, 往返超过 1.5 秒记 y, 否则 g; 探针启动前的格子记 n
function beats(now) {
  let out = "";
  for (let i = BEAT_SLOTS - 1; i >= 0; i--) {
    const end = now - i * BEAT_SLOT_MS;
    const start = end - BEAT_SLOT_MS;
    if (end <= started) {
      out += "n";
      continue;
    }
    const ticks = upTicks.filter((t) => t.ts > start && t.ts <= end);
    if (ticks.some((t) => !t.up)) out += "r";
    else if (ticks.some((t) => t.rtt > SLOW_RTT_MS)) out += "y";
    else out += "g";
  }
  return out;
}

// 主机卡定时帧 (#2095): 没变就不发, 最多隔一格心跳补发; 有人在看 (demand) 与连上时照发 (probe-state.mjs hostDue; 模块缺了照旧每次发)
function sendHost(force = true) {
  const now = Date.now();
  const f = { t: "host", subject, info: hostInfo(), last: history[history.length - 1], avail: availability(), beats: beats(now), beatsAt: now };
  if (ws?.readyState === WebSocket.OPEN && (keep?.hostDue?.(f, now, force, BEAT_SLOT_MS) ?? true)) send(f);
}

function sendPing() {
  if (ws.readyState !== WebSocket.OPEN) return;
  pingAt = Date.now();
  ws.send("ping");
}

function remember(point) {
  history.push(point);
  if (history.length > HISTORY_POINTS) history.shift();
}

// 告警在本地判断 (probe-alert.mjs): 连续几分钟超限才发, 冷却内不重复, 同一分钟的合并一条; 配了群就同时进群 @ 调度方
let alerter = null;
let alertGroup = null;

function checkAlerts(point) {
  if (!alerter) return;
  const out = alerter.check({ ...point.values, ...alerts.alertValues(point.values.load) });
  const text = alerts.alertText(subject, out, alerter.sustain);
  if (!text) return;
  notify(text);
  if (alertGroup) alerts.pushGroup(alertGroup, text, { ua: AGENT_UA });
}

async function notify(text) {
  console.log(`告警: ${text}`);
  try {
    const res = await fetch(new URL(SEND_PATH, server), {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}`, "user-agent": AGENT_UA },
      body: JSON.stringify({ src: `${DEVICE_PREFIX}-${subject}`, body: { kind: "text", text } }),
    });
    if (!res.ok) console.error(`告警发送失败: HTTP ${res.status}`);
  } catch (e) {
    console.error(`告警发送失败: ${e.message}`);
  }
}

function send(frame) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(frame));
}

function onDemand(frame) {
  clearInterval(live);
  live = undefined;
  if (!frame.subjects.includes(subject)) {
    console.log("没人在看, 停止实时推送");
    return;
  }
  console.log(`有人在看, 每 ${frame.intervalMs}ms 推送`);
  sendHost();
  send({ t: "metric", subject, points: history, history: true });
  live = setInterval(() => send({ t: "metric", subject, points: [sample()] }), frame.intervalMs);
}

function connect() {
  const url = new URL("/ws", server.replace(/^http/, "ws"));
  url.searchParams.set("token", token);
  url.searchParams.set("device", `${DEVICE_PREFIX}-${subject}`);
  ws = new WebSocket(url, { headers: { "User-Agent": AGENT_UA } });
  const dog = watchLink({ connectMs: CONNECT_MS, pingMs: PING_MS, maxMissed: PING_MISS_MAX, ping: sendPing, dead: lost });
  ws.onopen = () => {
    retry = RETRY_MIN_MS;
    console.log(`已连接, 提供主体 ${subject}`);
    if (justUpdated) {
      clearTimeout(bootWatch);
      setTimeout(() => ws?.readyState === WebSocket.OPEN && rmSync(join(HERE, BOOT_MARK), { force: true }), BOOT_STABLE_MS);
    }
    send({ t: "offer", subjects: [subject] });
    sendHost();
    agent?.onConnect();
    dog.opened();
  };
  ws.onmessage = (e) => {
    if (e.data === "pong") {
      dog.pong();
      if (pingAt) rtt = Date.now() - pingAt;
      pingAt = 0;
      return;
    }
    const frame = JSON.parse(e.data);
    if (frame.t === "demand") onDemand(frame);
    else if (frame.t === "probe_update") void selfUpdate();
    else if (frame.t?.startsWith("term") || frame.t?.startsWith("fs_") || frame.t?.startsWith("dk_")) term?.handle(frame);
    else if (frame.t?.startsWith("ag_")) agent?.handle(frame);
  };
  function lost(why) {
    dropSocket(ws);
    term?.detachAll();
    pingAt = 0;
    clearInterval(live);
    live = undefined;
    console.log(`连接断开 (${why}), ${retry / 1000}s 后重连`);
    setTimeout(connect, retry);
    retry = Math.min(retry * 2, RETRY_MAX_MS);
  }
  ws.onclose = (e) => dog.fail(`close ${e.code}`);
  ws.onerror = (e) => dog.fail(`出错: ${e.message ?? e.error?.message ?? "未知"}`);
}

// 远程更新 (#184, #206): 下载, 自检, 备份, 替换都在 probe-update.mjs; 任一步失败都不动当前版本, 也不断线。
// 换好后退出, systemd (Restart=always), launchd (KeepAlive), Windows 守护循环 (AIOA_SUPERVISED=1) 拉起新版; 都没有 (nohup 起的) 就自己再起一个
let updating = false;
// 进度报给服务端, 主机页的 "全部更新" 据此画整体进度
const updateStatus = (stage, extra = {}) => send({ t: "probe_update_status", subject, stage, ...extra });
const updaterOpts = () => ({ here: HERE, server, ua: AGENT_UA, shell: SHELL_ON, agent: AGENT_ON, version: PROBE_VERSION });

// probe-update.mjs 是后来加的: 没有就先单独下载 (原子替换), 再加载
async function loadUpdater() {
  const f = join(HERE, UPDATER);
  if (!existsSync(f)) {
    const res = await fetch(new URL(`/${UPDATER}`, server), { headers: { "User-Agent": AGENT_UA } });
    if (!res.ok) throw new Error(`${UPDATER}: HTTP ${res.status}`);
    writeFileSync(`${f}.tmp`, Buffer.from(await res.arrayBuffer()));
    renameSync(`${f}.tmp`, f);
  }
  return import(`./${UPDATER}`);
}

async function selfUpdate() {
  if (updating) return;
  updating = true;
  try {
    const n = await (await loadUpdater()).stageAndSwap({ ...updaterOpts(), report: updateStatus });
    console.log(`已更新 ${n} 个文件, 自检通过, 重启`);
    updateStatus("restart");
  } catch (e) {
    console.error(`更新失败, 继续用当前版本: ${e.message}`);
    updateStatus("error", { err: e.message });
    updating = false;
    return;
  }
  // 让 restart 这一帧先发出去再退出
  await new Promise((r) => setTimeout(r, 300));
  agent?.close();
  if (!process.env.INVOCATION_ID && process.env.AIOA_SUPERVISED !== "1") {
    const log = openSync(join(HERE, "probe.log"), "a");
    spawn(process.execPath, process.argv.slice(1), { detached: true, stdio: ["ignore", log, log], env: process.env }).unref();
  }
  process.exit(0);
}

function tick() {
  const point = sample();
  remember(point);
  checkAlerts(point);
  // 发出的 ping 超过一个周期还没回, 按慢处理
  const pending = pingAt ? Date.now() - pingAt : 0;
  upTicks.push({ ts: Date.now(), up: ws?.readyState === WebSocket.OPEN, rtt: Math.max(rtt, pending) });
  if (upTicks.length > HISTORY_POINTS) upTicks.shift();
}

// 可选模块 (终端, Agent) 加载失败不能拖垮探针: 指标和在线照常, 只是没有这项功能
async function optional(name, load) {
  try {
    return await load();
  } catch (e) {
    console.error(`${name} 加载失败, 探针照常运行: ${e.message}`);
    return null;
  }
}

// 开机补齐缺的模块 (旧版远程更新只下载已有的文件名)
if (SHELL_ON || AGENT_ON) await optional("补齐探针文件", async () => (await loadUpdater()).heal(updaterOpts()));
const term = SHELL_ON ? await optional("终端", async () => (await import("./probe-term.mjs")).createTerminals(send)) : null;
if (term) console.log("终端已开启 (AIOA_SHELL=1)");
const agent = AGENT_ON ? await optional("Agent GUI", async () => (await import("./probe-agent.mjs")).createAgent({ send, subject, hub: { server, token, ua: AGENT_UA } })) : null;
// Agent 子进程是独立进程组, 探针退出时一并结束
if (agent) for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => (agent.close(), process.exit(0)));
// 告警模块缺了 (旧版远程更新没带上) 只是不告警
const alerts = await optional("告警", () => import("./probe-alert.mjs"));
if (alerts) {
  alerter = new alerts.Alerter({ rules: alerts.alertRules(), ...alerts.alertOptions() });
  alertGroup = alerts.groupTarget();
  if (alertGroup) console.log(`告警进群: ${alertGroup.room}${alertGroup.topic ? ` 议题 #${alertGroup.topic}` : ""} @ ${alertGroup.mentions.join(" ") || "无"}`);
}
// 接上重启前的历史: 在线率, 心跳条, 指标走势不因远程更新或重启清零; 模块缺了只是不接
const keep = await optional("历史数据", () => import("./probe-state.mjs"));
if (keep) {
  const old = keep.loadState(HERE, { stepMs: IDLE_SAMPLE_MS, max: HISTORY_POINTS });
  history.push(...old.history);
  upTicks.push(...old.upTicks);
  if (old.started) started = old.started;
  const save = () => keep.saveState(HERE, { history, upTicks, started });
  setInterval(save, STATE_SAVE_MS);
  process.on("exit", save);
  // 默认的 SIGTERM 不走 exit 事件 (开了 Agent 时它自己的处理会 exit)
  if (!agent) for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => process.exit(0));
}
remember(sample());
setInterval(tick, IDLE_SAMPLE_MS);
setInterval(() => sendHost(false), SNAPSHOT_MS);
connect();
