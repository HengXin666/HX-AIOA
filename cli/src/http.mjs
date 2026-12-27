// HTTP: 统一带密钥与 UA (默认 UA 会被防火墙拦), 429 / 5xx 指数退避
import { HEADER_SKILL, HEADER_SKILL_WANT, formatSkillHeader } from "./proto.mjs";
import { FALLBACK_HEADER, relayable } from "./relay.mjs";
import { agentsRelayable, agentsViaRelay, bridgesRelayable, bridgesViaRelay } from "./relay-agents.mjs";

export const VERSION = "0.9.78";
// 本命令行按哪个协议大版本写的; 握手时带上, 服务端据此给出兼容档位
export const PROTOCOL = 2;
export const USER_AGENT = `hx-aioa-agent/1 hxaioa-cli/${VERSION}`;
// 换出口 / 账号前自己重试几次; 调度方要快速换时 HXAIOA_RETRIES=0
const RETRIES = /^\d+$/.test(process.env.HXAIOA_RETRIES ?? "") ? Number(process.env.HXAIOA_RETRIES) : 5;
const BASE_DELAY_MS = 1000;
const RAW_TIMEOUT_MS = 30_000;
// 单次请求超时: 连接卡住也会断开, 按断网走重试 (ctx send 沿用 cid, 重发安全); HXAIOA_TIMEOUT_MS 可改
const DEFAULT_TIMEOUT_MS = 15_000;
export const REQUEST_TIMEOUT_MS = Number(process.env.HXAIOA_TIMEOUT_MS) > 0 ? Number(process.env.HXAIOA_TIMEOUT_MS) : DEFAULT_TIMEOUT_MS;
// 带额度的列表 (#1033 片5): 服务端最多等网关额度 8 秒, 慢的先标未知; 这里给一次请求的上限且不重试 (重试只会再等一轮), 不整表挂死; HXAIOA_AGENTS_TIMEOUT_MS 可改
const AGENTS_TIMEOUT_MS = Number(process.env.HXAIOA_AGENTS_TIMEOUT_MS) > 0 ? Number(process.env.HXAIOA_AGENTS_TIMEOUT_MS) : 20_000;
export const quotaOpts = { timeoutMs: AGENTS_TIMEOUT_MS, retries: 0 };
/** 长轮询 (服务端挂 waitS 秒) 的超时: 挂满再加一份普通超时当余量, 不提前掐断。 */
export const longPollTimeout = (waitS) => Math.max(0, Number(waitS) || 0) * 1000 + REQUEST_TIMEOUT_MS;

export class ApiError extends Error {
  constructor(status, message, data) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

const GUIDE_HEADER = "X-Aioa-Guide-Version";
let warned = false;
// 见到的新指令版本 (和配置里报到的不同), watch 据此退出码 3
let newer = "";
export const guideChanged = () => newer;
// 最近一个响应里服务端给的应有 skill 版本 (原样的头)
let want = "";
export const seenWant = () => want;

// 服务端每个响应都带当前指令版本; 和上次报到的不同就提示一次 (stderr, 不影响输出); 装了 skill 的不再管专属指令
function checkGuide(cfg, res, path) {
  const v = res.headers.get(GUIDE_HEADER);
  if (cfg.skill || !v || v === cfg.guide || /^\/api\/v1\/chat-agent\/(guide|ack)/.test(path)) return;
  newer = v;
  if (warned) return;
  warned = true;
  process.stderr.write(`专属指令已更新到 ${v}: 先运行 hxaioa guide --ack, 用新全文替换旧指令再继续。\n`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function headers(key, extra = {}) {
  return { Authorization: `Bearer ${key}`, "User-Agent": USER_AGENT, ...extra };
}

function skillHeader(cfg) {
  const s = cfg.skill;
  return s?.skills ? { [HEADER_SKILL]: formatSkillHeader({ setup: s.setup ?? 0, skills: s.skills }) } : {};
}

/**
 * 调接口; 返回 JSON (或 raw=true 时返回 Response)。timeoutMs 是单次请求超时, 长轮询传 longPollTimeout(wait)。
 * retry5xx=false 给服务端已经动手的非幂等请求 (发活, #880): 5xx 不再重发, 只重试断网与 429。
 * retries 覆盖重试次数: 重试只会再等一轮同样慢的请求时传 0 (#1033 片5 额度列表)。
 */
// more: 调用方多带的请求头 (如长轮询的回落原因与调用方, #2130); 读副本答不了时它给的原因照旧盖过
export async function call(cfg, method, path, body, { raw = false, timeoutMs = REQUEST_TIMEOUT_MS, retry5xx = true, retries = RETRIES, headers: more = {} } = {}) {
  if (!cfg.server || !cfg.key) throw new ApiError(0, "还没登录: 先运行 hxaioa login <服务地址> <密钥>");
  const extra = { ...skillHeader(cfg), ...more, ...(body === undefined ? {} : { "Content-Type": "application/json" }) };
  const init = { method, headers: headers(cfg.key, extra) };
  // 监听与巡检读先读 VPS 副本 (#1409), 答不了当次照旧走 CF 并带上原因 (#21337); 副本回的 429 (搜索限速) 同 CF 一样退避再试
  // 人员池 (#1803): 副本包加同一份合成代码答, 主 DO 这次要动状态或取不全就当次走 CF
  if (cfg.relay && !raw && agentsRelayable(method, path)) {
    const r = await agentsViaRelay(cfg.relay, path, init.headers, timeoutMs);
    if (r.data) return r.data;
    if (r.why) init.headers = { ...init.headers, [FALLBACK_HEADER]: r.why };
  }
  if (cfg.relay && !raw && bridgesRelayable(method, path)) {
    const r = await bridgesViaRelay(cfg.relay, init.headers, timeoutMs);
    if (r.data) return r.data;
    if (r.why) init.headers = { ...init.headers, [FALLBACK_HEADER]: r.why };
  }
  if (cfg.relay && relayable(method, path)) {
    for (let i = 0; ; i++) {
      const r = await cfg.relay.get(path, init.headers, timeoutMs);
      if (!r.res) {
        if (r.why) init.headers = { ...init.headers, [FALLBACK_HEADER]: r.why };
        break;
      }
      if (r.res.status === 429 && i < retries) {
        await sleep(BASE_DELAY_MS * 2 ** i);
        continue;
      }
      return raw && r.res.ok ? r.res : parsed(r.res);
    }
  }
  if (body !== undefined) init.body = typeof body === "string" ? body : JSON.stringify(body);
  for (let i = 0; ; i++) {
    let res;
    try {
      res = await fetch(cfg.server + path, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      if (i >= retries) throw new ApiError(0, `连不上服务端: ${e.message}`, { network: true });
      await sleep(BASE_DELAY_MS * 2 ** i);
      continue;
    }
    if ((res.status === 429 || (retry5xx && res.status >= 500)) && i < retries) {
      await sleep(BASE_DELAY_MS * 2 ** i);
      continue;
    }
    checkGuide(cfg, res, path);
    want = res.headers.get(HEADER_SKILL_WANT) || want;
    if (raw && res.ok) return res;
    return parsed(res);
  }
}

async function parsed(res) {
  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text.slice(0, 300) };
  }
  if (!res.ok) throw new ApiError(res.status, `${res.status} ${data.error ?? res.statusText}`, data);
  return data;
}

/** 拉 GitHub 上的文件 (raw, Releases, 接口): 不带密钥, 失败重试一次; 返回原始字节。 */
export async function fetchBytes(url, extra = {}) {
  for (let i = 0; ; i++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": USER_AGENT, ...extra }, signal: AbortSignal.timeout(RAW_TIMEOUT_MS) });
      if (!res.ok) throw new Error(`${res.status} ${url}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (e) {
      if (i >= 1) throw new ApiError(0, `下载失败: ${e.message}`);
      await sleep(BASE_DELAY_MS);
    }
  }
}

export const fetchText = async (url, extra) => (await fetchBytes(url, extra)).toString("utf8");

export const enc = encodeURIComponent;
