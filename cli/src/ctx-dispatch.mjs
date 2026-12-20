// hxaioa ctx agents | ask | reply (#861): 外接令牌有 dispatch 权限时调度颁发人网关里的云 Agent, 服务端切点 ctx.dispatch.*
import { readFileSync } from "node:fs";
import { PATH_CTX } from "./ctx-listen.mjs";
import { ApiError, call, enc } from "./http.mjs";

// 来源 protocol/src/v1/ctx.ts PATH_CTX_AGENTS / PATH_CTX_DISPATCH
export const PATH_AGENTS = `${PATH_CTX}/agents`;
export const PATH_DISPATCH = `${PATH_CTX}/dispatch`;
const POLL_MS = 3000;
// 等到点还没回复的退出码, 与 ctx listen 超时一致
const EXIT_PENDING = 2;
const ASK_HINT = "hxaioa ctx agents 看可用的 Agent";

const out = (s) => process.stdout.write(`${s.endsWith("\n") ? s : `${s}\n`}`);
const note = (s) => process.stderr.write(`${s}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function agentLine(a) {
  const quota = a.quotaLeft === undefined ? "" : ` 额度剩 ${a.quotaLeft}%`;
  return `${a.name} (${a.gateway}/${a.agentId}) 网关 ${a.gatewayName} ${a.busy ? `忙${a.activity ? `: ${a.activity}` : ""}` : "空闲"}${quota}`;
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
    const r = await call(p, "GET", `${PATH_AGENTS}${v.quota ? "?quota=1" : ""}`);
    if (v.json) return out(JSON.stringify(r, null, 2));
    out(r.agents.length ? r.agents.map(agentLine).join("\n") : "颁发人的网关里没有 Agent");
    for (const e of r.errors ?? []) note(`网关 ${e.gateway} 取不到: ${e.error}`);
  },
  async ask(p, v, [ref, text]) {
    if (!ref) throw new ApiError(0, `缺少 Agent; ${ASK_HINT}`);
    const a = ref.includes("/") ? { gateway: ref.split("/", 2)[0], agentId: ref.split("/", 2)[1] } : pickAgent((await call(p, "GET", PATH_AGENTS)).agents, ref);
    const body = { gateway: a.gateway, agentId: a.agentId, text: text === "-" || text === undefined ? readFileSync(0, "utf8") : text, ...(v.project ? { projectId: v.project } : {}), ...(v.new ? { fresh: true } : {}), ...(v.title ? { title: v.title } : {}) };
    const sent = await call(p, "POST", PATH_DISPATCH, body);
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
