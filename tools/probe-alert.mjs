// 高占用告警 (#2128, 议题 #29480 方案 C): 探针本地判超限, 服务端不改
// 连续 sustain 次采样超限才算触发; 同一项触发后冷却 cooldownMs 内不再发; 同一次采样里新触发的几项合并成一条
// 配了外接令牌 (hxc_) 和群就经 /api/v1/ctx/send 发进群并 @ 调度方, 否则只走原来的 /api/send
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import os from "node:os";

const MEMINFO = "/proc/meminfo";
const PSI_MEMORY = "/proc/pressure/memory";
const CTX_SEND = "/api/v1/ctx/send";
const CTX_ID_PREFIX = "ctx_";
const CTX_MENTION = "ctx:";
export const ALERT_SUSTAIN = 3;
export const ALERT_COOLDOWN_MIN = 30;

// 规则表: key 对应 values 里的字段; limit 为 0 关闭
export function alertRules(env = process.env) {
  const n = (name, fallback) => {
    const v = Number(env[name]);
    return env[name] !== undefined && env[name] !== "" && Number.isFinite(v) ? v : fallback;
  };
  return [
    { key: "cpu", name: "CPU", unit: "%", limit: n("AIOA_ALERT_CPU", 90) },
    { key: "mem", name: "内存", unit: "%", limit: n("AIOA_ALERT_MEM", 90) },
    { key: "temp", name: "温度", unit: "°C", limit: n("AIOA_ALERT_TEMP", 85) },
    { key: "loadc", name: "每核负载", unit: "", limit: n("AIOA_ALERT_LOAD", 2) },
    { key: "swap", name: "swap", unit: "%", limit: n("AIOA_ALERT_SWAP", 80) },
    { key: "psi", name: "内存压力", unit: "%", limit: n("AIOA_ALERT_PSI", 20) },
  ].filter((r) => r.limit > 0);
}

export function alertOptions(env = process.env) {
  const n = (name, fallback) => (Number(env[name]) > 0 ? Number(env[name]) : fallback);
  return { sustain: n("AIOA_ALERT_SUSTAIN", ALERT_SUSTAIN), cooldownMs: n("AIOA_ALERT_COOLDOWN_MIN", ALERT_COOLDOWN_MIN) * 60_000 };
}

const round = (v) => Math.round(v * 10) / 10;

// swap 用了多少 (%), 没有 swap 返回 undefined
export function swapPercent(meminfo) {
  const kb = (k) => Number(new RegExp(`^${k}:\\s+(\\d+)`, "m").exec(meminfo)?.[1] ?? 0);
  const total = kb("SwapTotal");
  return total > 0 ? round((1 - kb("SwapFree") / total) * 100) : undefined;
}

// 内存压力: /proc/pressure/memory 的 some avg60 (过去一分钟有任务卡在等内存的时间占比)
export function psiSome(text) {
  const v = Number(/^some .*avg60=([\d.]+)/m.exec(text)?.[1]);
  return Number.isFinite(v) ? v : undefined;
}

const readText = (path) => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
};

// 告警额外看的几项 (不进指标历史)
export function alertValues(load) {
  const out = { loadc: round(load / Math.max(1, os.cpus().length)) };
  const swap = swapPercent(readText(MEMINFO));
  if (swap !== undefined) out.swap = swap;
  const psi = psiSome(readText(PSI_MEMORY));
  if (psi !== undefined) out.psi = psi;
  return out;
}

// 状态机: 每项 ok -> breach(n) -> firing; firing 时回落到阈值下 -> ok 并发一条恢复 (只对真正发出去过的)
export class Alerter {
  constructor({ rules, sustain = ALERT_SUSTAIN, cooldownMs = ALERT_COOLDOWN_MIN * 60_000, now = Date.now }) {
    this.rules = rules;
    this.sustain = sustain;
    this.cooldownMs = cooldownMs;
    this.now = now;
    this.breach = new Map();
    this.firing = new Map(); // key -> 发出去了没有
    this.sentAt = new Map();
  }

  // 返回本次要发的 { fired: [{rule, v}], recovered: [{rule, v}] }
  check(values) {
    const fired = [];
    const recovered = [];
    const t = this.now();
    for (const r of this.rules) {
      const v = values[r.key];
      if (v === undefined) continue;
      const n = v > r.limit ? (this.breach.get(r.key) ?? 0) + 1 : 0;
      this.breach.set(r.key, n);
      if (n >= this.sustain && !this.firing.has(r.key)) {
        const last = this.sentAt.get(r.key);
        const cooling = last !== undefined && t - last < this.cooldownMs;
        this.firing.set(r.key, !cooling);
        if (!cooling) {
          this.sentAt.set(r.key, t);
          fired.push({ rule: r, v });
        }
      } else if (n === 0 && this.firing.has(r.key)) {
        if (this.firing.get(r.key)) recovered.push({ rule: r, v });
        this.firing.delete(r.key);
      }
    }
    return { fired, recovered };
  }
}

const fmt = ({ rule, v }) => `${rule.name} ${v}${rule.unit}`;
const fmtLimit = ({ rule, v }) => `${rule.name} ${v}${rule.unit} (阈值 ${rule.limit}${rule.unit})`;

export function alertText(subject, { fired, recovered }, sustain = ALERT_SUSTAIN) {
  const parts = [];
  if (fired.length) parts.push(`主机 ${subject} 占用高, 连续 ${sustain} 分钟超限: ${fired.map(fmtLimit).join(", ")}`);
  if (recovered.length) parts.push(`主机 ${subject} 已恢复: ${recovered.map(fmt).join(", ")}`);
  return parts.join("\n");
}

// 进群的目标; 没配全就返回 null
export function groupTarget(env = process.env) {
  const token = env.AIOA_ALERT_CTX_TOKEN;
  const room = env.AIOA_ALERT_ROOM;
  if (!token || !room) return null;
  const mentions = [...new Set((env.AIOA_ALERT_MENTION ?? "").split(/[,\s]+/).filter(Boolean).map((m) => (m.startsWith(CTX_ID_PREFIX) ? CTX_MENTION + m : m)))];
  const topic = Number(env.AIOA_ALERT_TOPIC);
  return { server: env.AIOA_ALERT_CTX_SERVER || env.AIOA_SERVER, token, room, mentions, topic: Number.isInteger(topic) && topic > 0 ? topic : undefined };
}

export function groupBody(target, text) {
  const body = { room: target.room, text, cid: randomUUID() };
  if (target.mentions.length) body.mentions = target.mentions;
  if (target.topic) body.topic = target.topic;
  return body;
}

// 发进群, 失败只记日志 (告警不能拖垮探针); 返回 HTTP 状态或 0
export async function pushGroup(target, text, { ua, fetchFn = fetch } = {}) {
  try {
    const res = await fetchFn(new URL(CTX_SEND, target.server), {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${target.token}`, ...(ua ? { "user-agent": ua } : {}) },
      body: JSON.stringify(groupBody(target, text)),
    });
    if (!res.ok) console.error(`告警进群失败: HTTP ${res.status}`);
    return res.status;
  } catch (e) {
    console.error(`告警进群失败: ${e.message}`);
    return 0;
  }
}
