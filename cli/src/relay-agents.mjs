// 人员池读副本 (#1803): GET /ctx/agents 先问 hxoad 要副本包 (主 DO 推的调度镜像 + 现取的网关工作区与额度), 用与主 DO 同一份协议代码合成回应;
// 主 DO 这次会动状态 (移出待命池, 补额度, 预警换档) 或取不全时回落 CF, 原因带 agents_<原因>
import { composeAgents } from "./agents-compose.gen.mjs";
import { PATH_CTX_AGENTS } from "./paths.gen.mjs";

// 来源 protocol/src/v1/ctx-relay.ts CTX_RELAY_AGENTS_SRC (hxoad 上是 /v1/aioa/ctx/agents/src)
const SRC = `${PATH_CTX_AGENTS}/src`;
const ON = "1";

export const agentsRelayable = (method, path) => method === "GET" && (path === PATH_CTX_AGENTS || path.startsWith(`${PATH_CTX_AGENTS}?`));

/** 查询参数照服务端 agentsInput: pick 隐含 quota, group 与 platform 去空白, 空的不带。 */
export function agentsQueryOf(path) {
  const q = new URL(path, "http://x").searchParams;
  const pick = q.get("pick") === ON;
  const group = q.get("group")?.trim();
  const platform = q.get("platform")?.trim();
  return { quota: pick || q.get("quota") === ON, ...(pick ? { pick } : {}), ...(group ? { group } : {}), ...(q.get("full") === ON ? { full: true } : {}), ...(platform ? { platform } : {}) };
}

/** 返回 { data } (副本合成的回应) 或 { why } (当次回落 CF 的原因)。 */
export async function agentsViaRelay(relay, path, headers, timeoutMs, now = () => Date.now()) {
  const q = agentsQueryOf(path);
  const r = await relay.get(`${SRC}${q.quota || q.full ? "?quota=1" : ""}`, headers, timeoutMs);
  if (!r.res) return { why: r.why };
  if (!r.res.ok) return { why: "relay_down" };
  let src;
  try {
    src = await r.res.json();
  } catch {
    return { why: "agents_bad" };
  }
  if (!src?.mirror || typeof src.gw !== "object") return { why: "agents_bad" };
  const out = composeAgents(src, q, now());
  return out.reply ? { data: out.reply } : { why: `agents_${out.fallback}` };
}
