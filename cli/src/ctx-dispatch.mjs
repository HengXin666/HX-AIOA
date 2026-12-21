// hxaioa ctx agents | agent | ask | reply (#861 #877): 外接令牌有 dispatch 权限时列出 (分组, 额度), 改名移组与调度颁发人网关里的云 Agent, 服务端切点 ctx.dispatch.*
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { PATH_CTX } from "./ctx-listen.mjs";
import { ApiError, call, enc } from "./http.mjs";

// 来源 protocol/src/v1/ctx.ts PATH_CTX_AGENTS / PATH_CTX_DISPATCH
export const PATH_AGENTS = `${PATH_CTX}/agents`;
export const PATH_DISPATCH = `${PATH_CTX}/dispatch`;
// 来源 protocol/src/v1/ctx.ts PATH_CTX_DISPATCH_BRIDGE / PATH_CTX_GRANT_RELEASE_BY_CTX (#893)
export const PATH_DISPATCH_BRIDGE = `${PATH_CTX}/dispatch-bridge`;
const pathRelease = (id) => `${PATH_CTX}/grants/${enc(id)}/release`;
const RELEASE_ACTIONS = ["room", "revoke"];
const ASK_NOT_DISPATCH = "提醒: ask 只用于探活 / 问额度, 派活用 hxaioa ctx dispatch <Agent> --room <群> [--topic id], 接好后在群里 @ 它 (#893)";
const POLL_MS = 3000;
// 发活要等网关受理 (服务端单次 20 秒, 被拒换 IP 最多再试 3 次): 单次超时放宽, 免得还在发就掐断重发 (#880); HXAIOA_SEND_TIMEOUT_MS 可改
const SEND_TIMEOUT_MS = Number(process.env.HXAIOA_SEND_TIMEOUT_MS) > 0 ? Number(process.env.HXAIOA_SEND_TIMEOUT_MS) : 120_000;
// 与服务端 CTX_CID_MAX 一致
const CID_MAX = 128;
// 等到点还没回复的退出码, 与 ctx listen 超时一致
const EXIT_PENDING = 2;
const ASK_HINT = "hxaioa ctx agents 看可用的 Agent";

const out = (s) => process.stdout.write(`${s.endsWith("\n") ? s : `${s}\n`}`);
const note = (s) => process.stderr.write(`${s}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

const meterText = (m) => (m.unit === "percent" ? `${m.label} 用了 ${m.used}%` : `${m.label} ${m.used}/${m.limit}`);

/** 额度一段: 满 / 剩 n% (各项 已用/总量); 取不到写原因; 没查额度时为空。 */
export function quotaText(a) {
  if (a.quotaLeft === undefined) return a.quotaError ? ` 额度取不到: ${a.quotaError}` : "";
  const detail = a.quotaMeters?.length ? ` (${a.quotaMeters.map(meterText).join(", ")})` : "";
  return a.quotaFull ? ` 额度满${detail}` : ` 额度剩 ${a.quotaLeft}%${detail}`;
}

export function agentLine(a) {
  // 网关里本来就叫 "[工作区]" 这类带方括号的名字不再套一层
  const group = a.group ? `${/^\[.*\]$/.test(a.group) ? a.group : `[${a.group}]`} ` : "";
  const busy = a.busy ? `忙${a.busySource === "run" ? " (派的活在跑)" : ""}${a.activity ? `: ${a.activity}` : ""}` : "空闲";
  return `${group}${a.name} (${a.gateway}/${a.agentId}) 网关 ${a.gatewayName} ${busy}${quotaText(a)}`;
}

/** GET /ctx/agents 的查询: --group 分组, --full 只要额度满的, --quota 带额度。 */
export function agentsQuery(v) {
  const q = [v.quota || v.full ? "quota=1" : "", v.full ? "full=1" : "", v.group ? `group=${enc(v.group)}` : ""].filter(Boolean);
  return q.length ? `?${q.join("&")}` : "";
}

const listAgents = (p, v = {}) => call(p, "GET", `${PATH_AGENTS}${agentsQuery(v)}`);

/** 改名 / 移组 (#877): ref 同 ask 的写法, body 是 {name} 或 {group, create}。 */
/** ref 是 网关/agentId 时不查列表, 否则按名字或 agentId 在可调度列表里找。 */
const refOf = async (p, ref) => (ref.includes("/") ? { gateway: ref.split("/", 2)[0], agentId: ref.split("/", 2)[1] } : pickAgent((await listAgents(p)).agents, ref));

/** 调度经桥接 (#893) 的请求体: 群必填, 议题是正整数。 */
export function bridgeBody(a, v) {
  if (!v.room) throw new ApiError(0, "缺少 --room <群>: 调度要接进哪个群 (议题再加 --topic)");
  const topic = v.topic === undefined ? undefined : Number.parseInt(String(v.topic).replace(/^#/, ""), 10);
  if (topic !== undefined && !(topic > 0)) throw new ApiError(0, "--topic 要是议题 id");
  return { gateway: a.gateway, agentId: a.agentId, room: String(v.room), ...(topic ? { topic } : {}), ...(v.name ? { name: v.name } : {}), ...(v.workspace ? { workspace: true } : {}) };
}

export async function patchAgent(p, ref, body) {
  const a = ref.includes("/") ? { gateway: ref.split("/", 2)[0], agentId: ref.split("/", 2)[1] } : pickAgent((await listAgents(p)).agents, ref);
  return call(p, "PATCH", `${PATH_AGENTS}/${enc(a.gateway)}/${enc(a.agentId)}`, body);
}

/** <agent> 可写 网关/agentId, agentId 或名字 (不分大小写); 对不上或不止一个就报错。 */
export function pickAgent(list, ref) {
  const [g, id] = ref.includes("/") ? ref.split("/", 2) : [undefined, undefined];
  const hits = g ? list.filter((a) => a.gateway === g && a.agentId === id) : list.filter((a) => a.agentId === ref).length ? list.filter((a) => a.agentId === ref) : list.filter((a) => same(a.name, ref));
  if (hits.length === 1) return hits[0];
  if (!hits.length) throw new ApiError(0, `没有叫 ${ref} 的网关 Agent; ${ASK_HINT}`);
  throw new ApiError(0, `${ref} 对上了 ${hits.length} 个, 写成 网关/agentId:\n${hits.map(agentLine).join("\n")}`);
}

export function replyText(r) {
  if (r.pending) return `还没回复 (${r.messageId}); 稍后 hxaioa ctx reply ${r.messageId}`;
  if (r.error) return `出错: ${r.error}`;
  return r.text ?? `(没有回复正文, 状态 ${r.status ?? "?"})`;
}

/**
 * 发活 (#880): 带去重键 cid (每次一个, call 的重试沿用同一个请求体, 服务端同一 cid 只真发一次); 单次超时放宽, 5xx 不重发。
 * ask 与 MCP gateway_ask 共用。
 */
export function postDispatch(p, body, cid) {
  if (cid !== undefined && (!cid || String(cid).length > CID_MAX)) throw new ApiError(0, `--cid 要是 1 到 ${CID_MAX} 字`);
  return call(p, "POST", PATH_DISPATCH, { ...body, cid: cid === undefined ? randomUUID() : String(cid) }, { timeoutMs: SEND_TIMEOUT_MS, retry5xx: false });
}

export async function waitReply(p, messageId, seconds) {
  const until = Date.now() + seconds * 1000;
  for (;;) {
    const r = await call(p, "GET", `${PATH_DISPATCH}/${enc(messageId)}`);
    if (!r.pending || Date.now() + POLL_MS > until) return r;
    await sleep(POLL_MS);
  }
}

function settle(r, v) {
  if (v.json) out(JSON.stringify(r, null, 2));
  else out(replyText(r));
  if (r.pending) process.exitCode = EXIT_PENDING;
}

export const DISPATCH_SUB = {
  async agents(p, v) {
    const r = await listAgents(p, v);
    if (v.json) return out(JSON.stringify(r, null, 2));
    const none = v.group || v.full ? `没有符合条件的 Agent${v.group ? `; 分组有: ${[...new Set((r.groups ?? []).map((g) => g.name))].join(", ")}` : ""}` : "颁发人的网关里没有 Agent";
    out(r.agents.length ? r.agents.map(agentLine).join("\n") : none);
    if (r.agents.length > 1) note(`共 ${r.agents.length} 个, 忙 ${r.agents.filter((a) => a.busy).length} 个`);
    for (const e of r.errors ?? []) note(`网关 ${e.gateway} 取不到: ${e.error}`);
  },
  async agent(p, v, [op, ref, value]) {
    const body = op === "rename" ? { name: value } : op === "move" ? { group: value, ...(v.create ? { create: true } : {}) } : null;
    if (!body) throw new ApiError(0, "用法: hxaioa ctx agent rename <Agent> <新名字> | move <Agent> <分组> [--create]");
    if (!ref || !value) throw new ApiError(0, `缺少 Agent 或${op === "rename" ? "新名字" : "分组"}; ${ASK_HINT}`);
    const a = await patchAgent(p, ref, body);
    if (v.json) return out(JSON.stringify(a, null, 2));
    out(`已改: ${agentLine(a)}`);
  },
  async dispatch(p, v, [ref]) {
    if (!ref) throw new ApiError(0, `缺少 Agent; ${ASK_HINT}`);
    const body = bridgeBody(await refOf(p, ref), v);
    const r = await call(p, "POST", PATH_DISPATCH_BRIDGE, body, { timeoutMs: SEND_TIMEOUT_MS, retry5xx: false });
    if (v.json) return out(JSON.stringify(r, null, 2));
    const where = body.topic ? `议题 #${body.topic}` : `群 ${body.room}`;
    out(`已把 ${r.grant.name} (ctx:${r.grant.id}) 接进${where}, 接入说明已直送它本人; 它报到后在${where}里 @ 它派活, 议题结了用 hxaioa ctx release ${r.grant.id} room 让它回群`);
  },
  async release(p, v, [id, action]) {
    if (!id || !RELEASE_ACTIONS.includes(action)) throw new ApiError(0, "用法: hxaioa ctx release <令牌id> room|revoke");
    const r = await call(p, "POST", pathRelease(id), { action });
    if (v.json) return out(JSON.stringify(r, null, 2));
    out(action === "room" ? `${id} 已回到群里待命, 下次群里 @ 它时新开对话` : `${id} 已删除`);
  },
  async ask(p, v, [ref, text]) {
    if (!ref) throw new ApiError(0, `缺少 Agent; ${ASK_HINT}`);
    note(ASK_NOT_DISPATCH);
    const a = ref.includes("/") ? { gateway: ref.split("/", 2)[0], agentId: ref.split("/", 2)[1] } : pickAgent((await call(p, "GET", PATH_AGENTS)).agents, ref);
    const body = { gateway: a.gateway, agentId: a.agentId, text: text === "-" || text === undefined ? readFileSync(0, "utf8") : text, ...(v.project ? { projectId: v.project } : {}), ...(v.new ? { fresh: true } : {}), ...(v.title ? { title: v.title } : {}) };
    const sent = await postDispatch(p, body, v.cid);
    const wait = Number.parseInt(v.wait ?? "0", 10);
    if (!(wait > 0)) {
      if (v.json) return out(JSON.stringify(sent, null, 2));
      return out(`已发给 ${ref} (messageId ${sent.messageId}${sent.projectId ? `, 对话 ${sent.projectId}` : ""}); 取回复: hxaioa ctx reply ${sent.messageId}`);
    }
    note(`已发出 ${sent.messageId}, 等回复最多 ${wait} 秒`);
    settle(await waitReply(p, sent.messageId, wait), v);
  },
  async reply(p, v, [messageId]) {
    if (!messageId) throw new ApiError(0, "缺少 messageId");
    const wait = Number.parseInt(v.wait ?? "0", 10);
    settle(wait > 0 ? await waitReply(p, messageId, wait) : await call(p, "GET", `${PATH_DISPATCH}/${enc(messageId)}`), v);
  },
};
