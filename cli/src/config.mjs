// 配置与进度: ~/.hxaioa/config.json (服务地址 + 密钥, 权限 600) 与 state.json (每个群读到的位置, next 的本轮窗口)
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const DIR = process.env.HXAIOA_HOME || join(homedir(), ".hxaioa");
const CONFIG = join(DIR, "config.json");
const STATE = join(DIR, "state.json");
const BRIEF = join(DIR, "brief.json");
const CTX = join(DIR, "ctx.json");
const CTX_STATE = join(DIR, "ctx-state.json");
const PRIVATE = 0o600;

export function readJson(path) {
  if (!existsSync(path)) return {};
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return {};
  }
}

// 写入先落临时文件再 rename (#30999): 别的进程任何时候读到的都是整份旧文件或整份新文件, 不会读到截断一半的
export function writeJson(path, value) {
  mkdirSync(DIR, { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: PRIVATE });
  chmodSync(tmp, PRIVATE);
  renameSync(tmp, path);
}

const LOCK_STALE_MS = 10_000;
const LOCK_WAIT_MS = 5_000;
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

function withLock(path, fn) {
  mkdirSync(DIR, { recursive: true, mode: 0o700 });
  const lock = `${path}.lock`;
  const until = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      closeSync(openSync(lock, "wx", PRIVATE));
      break;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      const age = (() => { try { return Date.now() - statSync(lock).mtimeMs; } catch { return 0; } })();
      if (age > LOCK_STALE_MS || Date.now() > until) rmSync(lock, { force: true });
      else sleep(5 + Math.random() * 20);
    }
  }
  try {
    return fn();
  } finally {
    rmSync(lock, { force: true });
  }
}

/**
 * 读改写一份 JSON (#30999): 加锁串行, 读不出 (文件坏了) 就报错而不是当成空对象写回去,
 * 否则监听写游标这类小改动会把同一文件里的登录令牌整个冲掉。
 */
export function updateJson(path, fn) {
  return withLock(path, () => {
    let cur = {};
    if (existsSync(path)) {
      const raw = readFileSync(path, "utf8");
      try {
        cur = JSON.parse(raw);
      } catch {
        throw new Error(`${path} 不是合法 JSON, 没有改动它 (免得覆盖里面的登录); 检查后修好或删掉重登`);
      }
    }
    const next = fn(cur);
    writeJson(path, next);
    return next;
  });
}

/** 环境变量优先 (AIOA_SERVER / AIOA_KEY / AIOA_CHANNEL), 其次配置文件。skill 为已装的 { setup, skills, dir }。 */
export function loadConfig() {
  const f = readJson(CONFIG);
  const server = (process.env.AIOA_SERVER || f.server || "").replace(/\/+$/, "");
  const key = process.env.AIOA_KEY || f.key || "";
  return { server, key, channel: process.env.AIOA_CHANNEL || f.channel || "", me: f.me, guide: f.guide, skill: f.skill };
}

export function saveConfig(cfg) {
  updateJson(CONFIG, (c) => ({ ...c, ...cfg }));
}

export const configPath = CONFIG;
export const dataDir = DIR;

export function loadState() {
  const s = readJson(STATE);
  return { heads: s.heads ?? {}, last: s.last ?? 0, until: s.until ?? 0, round: s.round ?? null, feedback: s.feedback ?? {}, hxoa: s.hxoa ?? 0 };
}

/** watch --window 的截止时间 (ms): 跨多次调用累计等待, 0 清掉。 */
export function saveUntil(until) {
  updateJson(STATE, (s) => {
    if (until) s.until = until;
    else delete s.until;
    return s;
  });
}

/** next 的本轮: { started, at, until }; null 清掉 (本轮结束)。 */
export function saveRound(round) {
  updateJson(STATE, (s) => {
    if (round) s.round = round;
    else delete s.round;
    return s;
  });
}

/** feedback --new 的游标: 按 服务地址|群 存, 只在打印之后前进。 */
export function saveFeedbackCursor(key, cursor) {
  updateJson(STATE, (s) => ({ ...s, feedback: { ...(s.feedback ?? {}), [key]: String(cursor) } }));
}

/** 已通知过 hxoa 的最大 seq (#734), 同一条重复交付不再通知。 */
export function saveHxoaSeq(seq) {
  updateJson(STATE, (s) => ({ ...s, hxoa: seq }));
}

/** 记下读到的位置: 每个群一个 head, last 为见过的最大 seq (长连补发用)。 */
export function saveHead(channel, seq) {
  updateJson(STATE, (s) => {
    s.heads = s.heads ?? {};
    s.last = s.last ?? 0;
    if (channel) s.heads[channel] = Math.max(s.heads[channel] ?? 0, seq);
    s.last = Math.max(s.last, seq);
    return s;
  });
}

const mergeProfile = (name, patch) => (c) => ({ ...c, profiles: { ...(c.profiles ?? {}), [name]: { ...(c.profiles?.[name] ?? {}), ...patch } } });

/**
 * 外接令牌 (#266): ctx.json 只放登录 { profiles: { 名字: { server, token, id, name } } }, 只有 login / done / 自检写它,
 * 和定时巡群云 Agent 的群密钥分开存。
 */
export const loadCtx = () => readJson(CTX);
/** 改一个配置档的登录 (#30999): 只合并 patch, 锁内重读整份文件, 别的档和本档其他字段原样保留。 */
export const saveCtxProfile = (name, patch) => updateJson(CTX, mergeProfile(name, patch));
export const ctxPath = CTX;

/**
 * 外接令牌的进度 (#30999 隔离): ctx-state.json { profiles: { 名字: { cursor, trigger, watchCursor, relay } } }。
 * 监听写游标, watch 写游标, 读副本写主机状态都只写这份, 不再碰存令牌的 ctx.json, 怎么并发也冲不掉登录。
 * 0.9.83 及以前这些字段在 ctx.json 里, 读的时候这份没有就回落读那边。
 */
export const loadCtxState = () => readJson(CTX_STATE);
export const saveCtxState = (name, patch) => updateJson(CTX_STATE, mergeProfile(name, patch));
export const ctxStatePath = CTX_STATE;

const PROGRESS = ["cursor", "trigger", "watchCursor", "relay"];

/** 本档进度 (#30999): 先读 ctx-state.json, 没有的字段回落 0.9.83 及以前存在 ctx.json 里的。 */
export function progressOf(name, login = loadCtx().profiles?.[name] ?? {}) {
  const old = Object.fromEntries(PROGRESS.filter((k) => login[k] !== undefined).map((k) => [k, login[k]]));
  return { ...old, ...(loadCtxState().profiles?.[name] ?? {}) };
}

/** 整档换新 (register): 登录字段进 ctx.json, 进度字段进 ctx-state.json; 清掉的进度两边都清, 免得回落到旧游标。 */
export function saveSplit(name, patch) {
  const prog = Object.fromEntries(Object.entries(patch).filter(([k]) => PROGRESS.includes(k)));
  const login = Object.fromEntries(Object.entries(patch).filter(([k]) => !PROGRESS.includes(k)));
  saveCtxProfile(name, { ...login, ...Object.fromEntries(Object.keys(prog).map((k) => [k, undefined])) });
  if (Object.keys(prog).length) saveCtxState(name, prog);
}

/**
 * 登录自检 (#30999): ctx.json 里本档还在, 令牌字段却没了 (不是 done 清成空串), 就是被别的进程整份写回冲掉的
 * (比如同一 HXAIOA_HOME 下还在跑 0.9.81 及以前的 CLI)。用本进程启动时读到的令牌写回, 别人换了新令牌就不动。返回是否写回了。
 */
export function healLogin(p) {
  if (process.env.AIOA_CTX_TOKEN || !p.key) return false;
  if ((loadCtx().profiles?.[p.name] ?? {}).token !== undefined) return false;
  saveCtxProfile(p.name, { server: p.server, token: p.key, ...(p.id ? { id: p.id } : {}) });
  return true;
}

/** 简报缓存: next 按版本只在变化时拿全文。 */
export const loadBrief = () => readJson(BRIEF);
export const saveBrief = (brief) => writeJson(BRIEF, brief);
