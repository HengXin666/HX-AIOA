// 人员池读副本 (#1803): GET /ctx/agents 先问 hxoad 要副本包 (主 DO 推的调度镜像与读数簿 + 现取的网关工作区 + 还没交回的补读), 用与主 DO 同一份协议代码合成回应;
// 该补读或选人要单查时让 hxoad 照 Worker 的取法直取单账号额度 (它攒一批交回主 DO), 读完再合成; 主 DO 这次要取整份额度, 移出待命池或有切面时回落 CF, 原因带 agents_<原因>
import { ctxBridgesOf, composeAgents } from "./agents-compose.gen.mjs";
import { PATH_CTX_AGENTS, PATH_CTX_BRIDGES } from "./paths.gen.mjs";

// 来源 protocol/src/v1/ctx-relay.ts CTX_RELAY_AGENTS_SRC / CTX_RELAY_AGENTS_FILL (hxoad 上是 /v1/aioa/ctx/agents/src 与 /fill)
const SRC = `${PATH_CTX_AGENTS}/src`;
const FILL = `${PATH_CTX_AGENTS}/fill`;
const ON = "1";
// 合成最多几轮: 补读一轮, 选人单查一轮, 再合成
const ROUNDS = 3;
// hxoad 等网关之外的余量
const SLACK_MS = 5_000;

export const agentsRelayable = (method, path) => method === "GET" && (path === PATH_CTX_AGENTS || path.startsWith(`${PATH_CTX_AGENTS}?`));

/** 查询参数照服务端 agentsInput: pick 隐含 quota, group 与 platform 去空白, 空的不带。 */
export function agentsQueryOf(path) {
  const q = new URL(path, "http://x").searchParams;
  const pick = q.get("pick") === ON;
  const group = q.get("group")?.trim();
  const platform = q.get("platform")?.trim();
  return { quota: pick || q.get("quota") === ON, ...(pick ? { pick } : {}), ...(group ? { group } : {}), ...(q.get("full") === ON ? { full: true } : {}), ...(platform ? { platform } : {}) };
}

async function jsonOf(r) {
  if (!r.res) return { why: r.why };
  if (!r.res.ok) return { why: "relay_down" };
  try {
    return { body: await r.res.json() };
  } catch {
    return { why: "agents_bad" };
  }
}

/** 返回 { data } (副本合成的回应) 或 { why } (当次回落 CF 的原因)。 */
export async function agentsViaRelay(relay, path, headers, timeoutMs, now = () => Date.now()) {
  const q = agentsQueryOf(path);
  // 带额度的 (#1766): hxoad 照主 DO 直取整份 /quota 一并给, 不再因主 DO 要取整份回落
  const got = await jsonOf(await relay.get(q.quota ? `${SRC}?quota=1` : SRC, headers, timeoutMs));
  if (got.why) return { why: got.why };
  const src = got.body;
  if (!src?.mirror || typeof src.gw !== "object") return { why: "agents_bad" };
  const done = new Set();
  for (let i = 0; i < ROUNDS; i++) {
    const out = composeAgents(src, q, now(), done);
    if (out.reply) return { data: out.reply };
    if (out.fallback) return { why: `agents_${out.fallback}` };
    const ask = out.ask;
    const qs = new URLSearchParams({ wait: String(ask.waitMs) });
    for (const r of ask.reads) qs.append("id", `${r.gateway}:${r.accountId}`);
    const fill = await jsonOf(await relay.get(`${FILL}?${qs}`, headers, Math.max(timeoutMs ?? 0, ask.waitMs + SLACK_MS)));
    if (fill.why) return { why: fill.why };
    if (!Array.isArray(fill.body?.reads)) return { why: "agents_bad" };
    src.reads = [...(src.reads ?? []), ...fill.body.reads];
    done.add(ask.stage);
  }
  return { why: "agents_rounds" };
}

// 桥接监控 (#2014): GET /ctx/bridges 用同一个副本包里的镜像 (颁发人的桥接令牌与各自最近一回合) 照主 DO 的 ctxBridgesOf 合成, 派活状态一变不再回落 CF;
// 镜像还没到或这把令牌不能调度时当次回落 (原因带 agents_<原因>), 再走原来的 /ctx/bridges 副本
export const bridgesRelayable = (method, path) => method === "GET" && path === PATH_CTX_BRIDGES;

/** 返回 { data } 或 { why }。 */
export async function bridgesViaRelay(relay, headers, timeoutMs, now = () => Date.now()) {
  // 只要镜像 (#2019): hxoad 不再为桥接监控现取各网关整份工作区; 旧 hxoad 不认 ws=0 照取, 结果一样
  const got = await jsonOf(await relay.get(`${SRC}?ws=0`, headers, timeoutMs));
  if (got.why) return { why: got.why };
  const bridges = got.body?.mirror?.bridges;
  if (!Array.isArray(bridges)) return { why: "agents_bad" };
  return { data: ctxBridgesOf(bridges, now()) };
}
