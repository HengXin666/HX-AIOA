// 直连 BotArk 网关 REST v1 的最小封装与事件流 (/api/v1/events SSE); 不经 http.mjs 的 call(), 那条会打 AIOA_SERVER
import { DirectError, scrub } from "./direct-config.mjs";
import { REQUEST_TIMEOUT_MS, USER_AGENT } from "./http.mjs";

export const PREFIX = "/api/v1";
export const PATH_EVENTS = "/events";
export const CODE_LOCKED = "account_locked_local_only";
export const STATUS_NOT_FOUND = 404;
const STATUS_FORBIDDEN = 403;
const STATUS_SERVER = 500;
const ERR_MAX = 200;
const BACKOFF_MIN_MS = 1000;
const BACKOFF_MAX_MS = 30_000;
// 去重表与拼接中的回复各留多少条, 常驻监听不无限涨
const SEEN_MAX = 2000;
export const enc = encodeURIComponent;

const headers = (c, extra = {}) => ({ Authorization: `Bearer ${c.key}`, "User-Agent": USER_AGENT, ...extra });
const str = (v) => (typeof v === "string" ? v.trim() : "");
const obj = (v) => (typeof v === "object" && v !== null && !Array.isArray(v) ? v : {});

/** 一次 REST 调用, 返回 JSON; 非 2xx 或 ok:false 抛 DirectError (带 status 与网关的 error.code)。 */
export async function api(c, method, path, body) {
  const json = body === undefined ? {} : { "Content-Type": "application/json" };
  let res;
  try {
    res = await fetch(c.base + PREFIX + path, { method, headers: headers(c, json), ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (e) {
    throw new DirectError(scrub(`连不上 BotArk 网关 ${c.base}: ${e.cause?.code ?? e.message}`, c.key));
  }
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = null;
  }
  if (res.ok && data && data.ok !== false) return data;
  const err = obj(data?.error);
  const code = str(err.code) || str(data?.code);
  const msg = str(err.message) || str(data?.error) || str(data?.message) || text.slice(0, ERR_MAX);
  throw new DirectError(scrub(`BotArk ${method} ${path.split("?")[0]} 返回 ${res.status}${msg ? `: ${msg}` : ""}`, c.key), { status: res.status, code });
}

/** 网关说目标不存在或本地锁定: 本地工作区缓存过时了。 */
export const isStale = (e) => e instanceof DirectError && (e.status === STATUS_NOT_FOUND || (e.status === STATUS_FORBIDDEN && e.code === CODE_LOCKED));

/** SSE 切块: 回调每个完整事件 (event, data), 返回没切完的尾巴。 */
export function sseParse(buf, on) {
  let rest = buf.replace(/\r\n/g, "\n");
  for (let i = rest.indexOf("\n\n"); i >= 0; i = rest.indexOf("\n\n")) {
    const block = rest.slice(0, i);
    rest = rest.slice(i + 2);
    let ev = "message";
    const data = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) ev = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    }
    if (data.length) on(ev, data.join("\n"));
  }
  return rest;
}

const trim = (m) => {
  while (m.size > SEEN_MAX) m.delete(m.keys().next().value);
};

/**
 * 一条 data: message_delta 按 messageId 拼正文 (增量或全量都认), done:true 时返回落定的回复, 其余返回 null。
 * 字段口径同 protocol/src/v1/plugin-cloud-agent.ts parseCloudAgentStreamEvent。
 */
export function doneOf(data, parts) {
  let e;
  try {
    e = obj(JSON.parse(data));
  } catch {
    return null;
  }
  const id = str(e.messageId);
  if (e.type !== "message_delta" || !id) return null;
  const msg = obj(e.message);
  const piece = typeof e.text === "string" ? e.text : "";
  const had = parts.get(id) ?? "";
  const text = piece.startsWith(had) ? piece : had + piece;
  parts.set(id, text);
  trim(parts);
  if (e.done !== true) return null;
  parts.delete(id);
  const accountId = str(e.accountId) || str(msg.accountId);
  const projectId = str(e.projectId) || str(e.conversationId) || str(e.sessionId) || str(msg.projectId);
  const agentId = str(e.botId) || str(msg.botId);
  return { type: "done", messageId: id, ...(accountId ? { accountId } : {}), ...(projectId ? { projectId } : {}), ...(agentId ? { agentId } : {}), text };
}

const sleep = (ms, signal) =>
  new Promise((r) => {
    const t = setTimeout(r, ms);
    signal.addEventListener("abort", () => (clearTimeout(t), r()), { once: true });
  });

/**
 * 常驻读事件流直到 signal 中止: 每个 messageId 的 done 只回调一次 (网关同一条推两次, 重连后也不重复);
 * 断线按 1 到 30 秒退避加抖动重连; 4xx 是配置问题, 直接抛出不重连。onOpen 在每次连上时调用。
 */
export async function follow(c, { signal, onDone, onOpen = () => {}, onDrop = () => {} }) {
  const seen = new Set();
  const parts = new Map();
  let delay = BACKOFF_MIN_MS;
  while (!signal.aborted) {
    try {
      const res = await fetch(c.base + PREFIX + PATH_EVENTS, { headers: headers(c, { Accept: "text/event-stream" }), signal });
      if (!res.ok) {
        const e = new DirectError(`BotArk 事件流返回 ${res.status}`, { status: res.status });
        if (res.status < STATUS_SERVER) throw e;
        onDrop(e.message);
      } else {
        onOpen();
        delay = BACKOFF_MIN_MS;
        const dec = new TextDecoder();
        let buf = "";
        for await (const chunk of res.body) {
          buf = sseParse(buf + dec.decode(chunk, { stream: true }), (ev, data) => {
            const d = doneOf(data, parts);
            if (!d || seen.has(d.messageId)) return;
            seen.add(d.messageId);
            trim(seen);
            onDone(d);
          });
        }
        onDrop("事件流断了");
      }
    } catch (e) {
      if (signal.aborted) return;
      if (e instanceof DirectError) throw e;
      onDrop(scrub(`事件流连不上: ${e.cause?.code ?? e.message}`, c.key));
    }
    await sleep(Math.round(delay * (0.5 + Math.random() / 2)), signal);
    delay = Math.min(delay * 2, BACKOFF_MAX_MS);
  }
}
