// VPS 读副本 (#1409): 监听与巡检读 (listen, stream, board, topics, topics/<n>, bridges, messages, search, me; 回合结果, 引用链, 合并转发 #1744) 先读 hxoad 的副本, 答不了当次回落 CF
// 回落时把原因带给 CF (#21337), hxaioa ctx cf 的入口里看得到 "· 回落 <原因>"
// 契约 docs/api/ctx-relay.md; 直连谁 GET /ctx/relay 问一次存在本档 ctx.json 的 relay, 过期或全部主机都不通才再问
import { PATH_CTX, PATH_CTX_RELAY } from "./paths.gen.mjs";

// 来源 protocol/src/v1/ctx-relay.ts
const PREFIX_HUB = "/api/v1";
const PREFIX_RELAY = "/v1/aioa";
const RELAY_HEADER = "X-Aioa-Relay";
const DEFAULT_TTL_S = 86_400;
const MISS_MS = 6 * 3_600_000;
const READS = new RegExp(`^${PATH_CTX}/(listen|stream|board|topics(/\\d+)?|bridges|messages|search|me|(turn|thread|bundle)/\\d+)(\\?|$)`);
// 来源 protocol/src/v1/ctx-relay.ts CTX_RELAY_FALLBACK_HEADER
export const FALLBACK_HEADER = "X-Aioa-Relay-Fallback";
const CODE_RE = /^[a-z_]{1,32}$/;
// 副本当场去 Hub 取 (miss) 最多 10 秒, 再加余量
const READ_TIMEOUT_MS = 15_000;
// 本进程里全部主机都不通后, 隔多久再试 (常驻的 listen --follow 不每轮都撞)
const DOWN_MS = 60_000;
const FALLBACK = new Set([401, 409, 503]);
// 副本连上了但答不了 (上游没连上, 不认这把令牌, #1678): 主机没变, 不重问直连谁; 这台记进本档多久内不试, 跨进程生效 (每分钟一跑的巡检不每次都撞再问)
const SKIP_MS = 10 * 60_000;
const SKIP = new Set(["relay_down", "relay_unauthorized"]);
// relay_down 只跳这么久就再试 (#1922 答成过的; #2054 起没答成过的也是): 多是 Hub 部署 / DO 重启的重连, hxoad 已在窗口内等过, 跳 10 分钟会让这期间的读全进主 Hub (backoff 每小时约 90 次);
// 再试一次只碰 VPS 副本, 不进 CF。答成时刻仍记进本档 relay.ok (每台最多每 OK_EVERY_MS 写一次), relay_unauthorized 照旧跳 SKIP_MS
const RIDE_SKIP_MS = 60_000;
const OK_EVERY_MS = 60_000;
// 副本自己说这个接口没有 (带副本头的 404, 旧 hxoad 没有 ctx/me): 只这一次回落, 不拉黑这台, 别的接口照读副本
const NO_PATH = "relay_not_found";
// 调用方中止了在途的长轮询 (#1837)
export const STOPPED = "stop";

export const relayable = (method, path) => method === "GET" && READS.test(path);
export const relayPath = (path) => PREFIX_RELAY + path.slice(PREFIX_HUB.length);

/**
 * 一个配置档的副本状态: store 读写本档 ctx.json 的 relay ({ hosts, at, ttlS, miss: { base: 时刻 } }); ask 去 CF 问直连谁。
 * get 返回 { res } (2xx 或副本转来的 Hub 错误) 或 { why } (当次回落 CF 的原因; 没配副本主机时没有 why)。
 */
export function relayState(store, ask, now = () => Date.now()) {
  let down = 0;
  let pending = null;
  const fresh = (r) => r && Array.isArray(r.hosts) && now() - (r.at ?? 0) < (r.ttlS ?? DEFAULT_TTL_S) * 1000;
  async function hosts() {
    let r = store.load();
    if (!fresh(r)) {
      pending ??= ask()
        .then((x) => ({ hosts: Array.isArray(x?.hosts) ? x.hosts : [], ttlS: x?.ttlS ?? DEFAULT_TTL_S }))
        .catch((e) => ({ hosts: [], ttlS: e?.status === 404 ? MISS_MS / 1000 : 600 }))
        .then((x) => (store.save({ ...x, at: now(), miss: r?.miss ?? {} }), store.load()));
      r = await pending;
      pending = null;
    }
    const miss = r.miss ?? {};
    const skip = r.skip ?? {};
    return r.hosts.filter((h) => h?.base && !(now() - (miss[h.base] ?? 0) < MISS_MS) && !(now() < (skip[h.base] ?? 0)));
  }
  const mark = (k, base, at) => {
    const r = store.load() ?? {};
    store.save({ ...r, [k]: { ...(r[k] ?? {}), [base]: at } });
  };
  const markMiss = (base) => mark("miss", base, now());
  const okAt = (base) => store.load()?.ok?.[base] ?? 0;
  const markOk = (base) => now() - okAt(base) >= OK_EVERY_MS && mark("ok", base, now());
  const skipFor = (_base, why) => (why === "relay_down" ? RIDE_SKIP_MS : SKIP_MS);
  const skipped = () => Object.values(store.load()?.skip ?? {}).some((t) => now() < t);
  // 全部主机都不通: 下次启动重问直连谁 (失效才刷新)
  const expire = () => {
    const r = store.load();
    if (r) store.save({ ...r, at: 0 });
  };
  return {
    async usable() {
      return now() >= down && (await hosts()).length > 0;
    },
    // signal (#1837): 调用方不等了 (等到了, 换另一路) 就中止在途的长轮询, 回 { why: "stop" }, 不记这台不通
    async get(path, headers, timeoutMs, fetchImpl = fetch, signal) {
      if (now() < down) return { why: "backoff" };
      const list = await hosts();
      if (!list.length) return { why: skipped() ? "backoff" : store.load()?.hosts?.length ? "relay_not_found" : undefined };
      let why = "unreachable";
      let reached = false;
      for (const h of list) {
        let res;
        try {
          const t = AbortSignal.timeout(Math.max(timeoutMs ?? 0, READ_TIMEOUT_MS));
          res = await fetchImpl(h.base + relayPath(path), { headers, signal: signal ? AbortSignal.any([t, signal]) : t });
        } catch (e) {
          if (signal?.aborted) return { why: STOPPED };
          why = e?.name === "TimeoutError" ? "timeout" : "unreachable";
          continue;
        }
        if (res.status === 404 && !res.headers.get(RELAY_HEADER)) {
          markMiss(h.base);
          why = NO_PATH;
          continue;
        }
        if (res.status === 404 && (await res.clone().json().catch(() => ({})))?.code === NO_PATH) return { why: NO_PATH };
        if (FALLBACK.has(res.status) || res.status >= 500) {
          const code = (await res.json().catch(() => ({})))?.code;
          why = CODE_RE.test(code ?? "") ? code : res.status === 409 ? "relay_stale" : "relay_down";
          if (res.status === 409) return { why };
          if (SKIP.has(why)) {
            reached = true;
            mark("skip", h.base, now() + skipFor(h.base, why));
          }
          continue;
        }
        if (res.ok) markOk(h.base);
        return { res };
      }
      down = now() + DOWN_MS;
      if (!reached) expire();
      return { why };
    },
  };
}

/** 本档的副本: ctx.json profiles[name].relay; 问直连谁走 CF 一次 (旧服务端 404 就 6 小时不再问)。 */
export function profileRelay(name, { loadCtx, saveCtx }, ask) {
  const store = {
    load: () => loadCtx().profiles?.[name]?.relay,
    save: (relay) => {
      const c = loadCtx();
      const profiles = { ...(c.profiles ?? {}) };
      profiles[name] = { ...(profiles[name] ?? {}), relay };
      saveCtx({ ...c, profiles });
    },
  };
  return relayState(store, ask);
}

export { PATH_CTX_RELAY };
