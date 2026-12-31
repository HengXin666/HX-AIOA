// hxaioa ctx agents | agent | ask | reply (#861 #877): 外接令牌有 dispatch 权限时列出 (分组, 额度), 改名移组与调度颁发人网关里的云 Agent, 服务端切点 ctx.dispatch.*
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { PATH_CTX } from "./ctx-listen.mjs";
import { dispatchWithFailover } from "./ctx-failover.mjs";
import { viaWs } from "./ctx-watch.mjs";
import { viaRelayAsk } from "./relay-wait.mjs";
import { pollLoop } from "./stream-link.mjs";
import { ApiError, call, enc, longPollTimeout, quotaOpts } from "./http.mjs";
import { PICK_LEFT_MIN, PICK_USED_MAX, quotaAmple, quotaRoom } from "./proto.mjs";
import { PATH_CTX_AGENTS as PATH_AGENTS, PATH_CTX_DISPATCH as PATH_DISPATCH, PATH_CTX_DISPATCH_BRIDGE as PATH_DISPATCH_BRIDGE } from "./paths.gen.mjs";

// 来源 protocol/src/v1/ctx.ts PATH_CTX_AGENTS / PATH_CTX_DISPATCH
export { PATH_AGENTS };
export { PATH_DISPATCH };
// 来源 protocol/src/v1/ctx.ts PATH_CTX_DISPATCH_BRIDGE / PATH_CTX_GRANT_RELEASE_BY_CTX (#893)
export { PATH_DISPATCH_BRIDGE };
const pathRelease = (id) => `${PATH_CTX}/grants/${enc(id)}/release`;
const RELEASE_ACTIONS = ["room", "revoke"];
// 同议题已有接入的状态说法 (#1853)
const HELD_TEXT = { idle: "空闲", working: "在干", pending: "待报到" };
// 取消重开 (#1821): 来源 protocol/src/v1/ctx.ts PATH_CTX_GRANT_RECONNECT_BY_CTX
const pathReconnect = (id) => `${PATH_CTX}/grants/${enc(id)}/reconnect`;
const RECONNECT_USAGE = "用法: hxaioa ctx reconnect <令牌id|名字> | --stale  (--stale 把没带工作区的旧接入都取消重开)";
const wsNote = (r) => (r.workspace ? "带上了工作区, 它查 hxaioa workspaces 就有登录" : `没带上工作区${r.workspaceReport?.length ? ` (${r.workspaceReport.map((w) => `${w.name}: ${w.reason ?? w.state}`).join("; ")})` : ""}`);
const reconnectLine = (r) => `${r.grant.name}: 旧接入 ctx:${r.old} 已取消, 重新接入为 ctx:${r.grant.id}, ${wsNote(r)}; 接入说明已直送它本人`;
const ASK_NOT_DISPATCH = "提醒: ask 只用于探活 / 问额度, 派活用 hxaioa ctx dispatch <Agent> --room <群> [--topic id], 接好后在群里 @ 它 (#893)";
// 等回复走推送 (#1169): 订全局流的 ctx_ask 帧 (来源 protocol/src/v1/ctx-stream.ts CTX_ASK_KIND), WS 不通用 ?wait= 长轮询 (上限同 CTX_STREAM_MAX_WAIT_S)
const ASK_KIND = "ask_reply";
const ASK_WAIT_MAX_S = 55;
// 旧服务端没有推送也不认 ?wait=, 马上回 pending: 只对它退回旧的退避 (3 秒起翻倍, 封顶 30 秒)
const POLL_MS = 3000;
const POLL_MAX_MS = 30_000;
// 与服务端 bareId 一致: 回调里的 id 可能少了来源前缀 (hark_)
const bareId = (id) => String(id).replace(/^[a-z][a-z0-9]*_/i, "");
// 发活要等网关受理 (服务端单次 20 秒, 被拒换 IP 带等待总预算 2 分钟, 协议 CLOUD_AGENT_ROTATE_BUDGET_MS, #1053): 单次超时放宽, 免得还在发就掐断重发 (#880); HXAIOA_SEND_TIMEOUT_MS 可改
const SEND_TIMEOUT_MS = Number(process.env.HXAIOA_SEND_TIMEOUT_MS) > 0 ? Number(process.env.HXAIOA_SEND_TIMEOUT_MS) : 150_000;
// 与服务端 CTX_CID_MAX 一致
const CID_MAX = 128;
// 等到点还没回复的退出码, 与 ctx listen 超时一致
const EXIT_PENDING = 2;
const ASK_HINT = "hxaioa ctx agents 看可用的 Agent";

const out = (s) => process.stdout.write(`${s.endsWith("\n") ? s : `${s}\n`}`);
const note = (s) => process.stderr.write(`${s}\n`);
const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

// token 数写成 75k / 1.2M / 8M (#1589 一眼分出总量)
export const tokenText = (n) => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${+(n / 1e3).toFixed(1)}k` : String(n));
const meterText = (m) => (m.unit === "percent" ? `${m.label} 用了 ${m.used}%` : m.unit === "token" ? `${m.label} ${tokenText(m.used)}/${tokenText(m.limit)}` : `${m.label} ${m.used}/${m.limit}`);
// 额度大小标记 (#1589): 按量计剩余不到 1M 的是小额度, 只有百分比读数的总量未知; 两者都排在额度充足的后面
export const sizeTag = (a) => (!a.quotaMeters?.length || quotaAmple(a) ? "" : quotaRoom(a) === undefined ? " [总量未知]" : ` [小额度 剩 ${tokenText(quotaRoom(a))}]`);

/** 额度一段: 用完 (带恢复时刻) / 满 / 剩 n% (各项 已用/总量); 取不到写原因; 没查额度时为空。 */
// 恢复时刻按 UTC+8 写 (#1158 P3), 如 12-24 08:00
const resetText = (ms) => new Date(ms + 8 * 3_600_000).toISOString().slice(5, 16).replace("T", " ");

export function quotaText(a) {
  if (a.quotaOut) return ` 额度用完${a.quotaResetAt ? `, ${resetText(a.quotaResetAt)} 恢复` : ""}`;
  if (a.quotaLeft === undefined) return a.quotaError ? ` 额度未知 (不自动派): ${a.quotaError}` : "";
  const detail = a.quotaMeters?.length ? ` (${a.quotaMeters.map(meterText).join(", ")})` : "";
  if (a.quotaFull) return ` 额度满${detail}${sizeTag(a)}`;
  return ` 已用 ${100 - a.quotaLeft}%${a.quotaLeft < PICK_LEFT_MIN ? ` (超过 ${PICK_USED_MAX}%, 不自动派)` : ""}${detail}${sizeTag(a)}`;
}

export function agentLine(a) {
  // 网关里本来就叫 "[工作区]" 这类带方括号的名字不再套一层
  const group = a.group ? `${/^\[.*\]$/.test(a.group) ? a.group : `[${a.group}]`} ` : "";
  return `${group}${a.name} (${a.gateway}/${a.agentId}) 网关 ${a.gatewayName} ${busyText(a)}${quotaText(a)}`;
}

// 忙的来源: 派的活在跑, 或桥接在议题里干活 (#1251)
const busyText = (a) => (a.busy ? `忙${a.busySource === "run" ? " (派的活在跑)" : a.busySource === "bridge" ? ` (${a.bridge?.topic ? `议题 #${a.bridge.topic}` : "群里"}干活)` : ""}${a.activity ? `: ${a.activity}` : ""}` : "空闲");

// 树里 Agent 一行: 名字, 平台, 网关里的引用, 忙闲与额度 (分组由缩进表示)
function treeLeaf(a) {
  return `${a.name}${a.platform ? ` [${a.platform}]` : ""} (${a.gateway}/${a.agentId}) ${busyText(a)}${quotaText(a)}`;
}

/**
 * 分组树 (#906): 每个网关一棵, 按 parentId 缩进两格, 同级按 order 再按原顺序; 分组后面是子孙里列出的 Agent 数。
 * 一级分组总显示 (一眼分出 AIOA使用中 / 本地使用中 / 未使用), 下级只显示子孙里有列出 Agent 的; 分组不在树里的 Agent 收在 "(未分组)"。
 * 服务端没给树 (分组都没有 parentId) 时返回 null, 调用方按旧的单行输出。
 */
export function agentTree(r) {
  const all = r.groups ?? [];
  if (!all.some((g) => g.parentId)) return null;
  const lines = [];
  const gateways = [...new Set([...all.map((g) => g.gateway), ...r.agents.map((a) => a.gateway)])];
  for (const gw of gateways) {
    const groups = all.filter((g) => g.gateway === gw);
    const agents = r.agents.filter((a) => a.gateway === gw);
    const ids = new Set(groups.map((g) => g.id));
    const kids = (pid) => groups.map((g, i) => [g, i]).filter(([g]) => (g.parentId && ids.has(g.parentId) ? g.parentId : "") === pid).sort(([a, i], [b, j]) => (a.order ?? 0) - (b.order ?? 0) || i - j).map(([g]) => g);
    const count = (g) => agents.filter((a) => a.groupId === g.id).length + kids(g.id).reduce((n, c) => n + count(c), 0);
    const walk = (g, depth) => {
      const n = count(g);
      if (depth && !n) return;
      const pad = "  ".repeat(depth);
      lines.push(`${pad}${g.name} (${n})`);
      for (const c of kids(g.id)) walk(c, depth + 1);
      for (const a of agents.filter((x) => x.groupId === g.id)) lines.push(`${pad}  ${treeLeaf(a)}`);
    };
    if (gateways.length > 1) lines.push(`网关 ${agents[0]?.gatewayName ?? gw}`);
    const base = gateways.length > 1 ? 1 : 0;
    for (const g of kids("")) walk(g, base);
    const loose = agents.filter((a) => !ids.has(a.groupId ?? ""));
    if (loose.length) lines.push(`${"  ".repeat(base)}(未分组) (${loose.length})`, ...loose.map((a) => `${"  ".repeat(base + 1)}${treeLeaf(a)}`));
  }
  return lines.join("\n");
}

/** 每个分组的全路径 (一级/二级/三级), 键是 网关 + 分组 id; 断链或成环时停在已走到的那段。 */
function pathMap(groups) {
  const key = (gw, id) => `${gw}\u0000${id}`;
  const byId = new Map(groups.map((g) => [key(g.gateway, g.id), g]));
  const path = (g, seen) => {
    const up = g.parentId && !seen.has(g.id) ? byId.get(key(g.gateway, g.parentId)) : undefined;
    return up ? `${path(up, seen.add(g.id))}/${g.name}` : g.name;
  };
  return new Map(groups.map((g) => [key(g.gateway, g.id), path(g, new Set())]));
}

/** 分组的全路径, 用在找不到时提示可写的 --group。 */
export const groupPaths = (groups) => [...new Set(pathMap(groups).values())];

/** --flat: 每行的 [分组] 换成全路径 (服务端给了树时)。 */
export function flatLines(r) {
  const paths = pathMap(r.groups ?? []);
  return r.agents.map((a) => agentLine({ ...a, group: paths.get(`${a.gateway}\u0000${a.groupId}`) ?? a.group })).join("\n");
}

/** GET /ctx/agents 的查询: --group 分组, --full 只要额度满的, --quota 带额度, --pick 另给排好的可派列表与统计 (#1158, 隐含 quota)。 */
export function agentsQuery(v) {
  const q = [v.pick ? "pick=1" : "", (v.quota || v.full) && !v.pick ? "quota=1" : "", v.full ? "full=1" : "", v.group ? `group=${enc(v.group)}` : "", v.platform ? `platform=${enc(v.platform)}` : ""].filter(Boolean);
  return q.length ? `?${q.join("&")}` : "";
}

const listAgents = (p, v = {}) => call(p, "GET", `${PATH_AGENTS}${agentsQuery(v)}`, undefined, v.quota || v.full || v.pick ? quotaOpts : undefined);

// 来源 protocol/src/v1/agent-pick.ts PICK_TIER_TEXT (#1929 两档, 小额度与总量未知的不进): 服务端已按档排好, 这里只给每行标是哪一档
const TIER_TEXT = ["已接入 额度充足", "未使用 额度充足"];
const tierOf = (a) => (a.attached ? 0 : 1);
const SMALL_ONLY = "可派的只剩小额度或总量未知的, 稍大的活可能干不完";
const AUTO = "auto";

/** --pick 的输出 (#1158): 排好的可派列表 (第一行就是 dispatch auto 会选的), 末尾一行统计。 */
export function pickLines(r) {
  const s = r.stats;
  const head = s ? `共 ${s.total} 个: 已接入 ${s.attached}, 空闲 ${s.idle}, 空闲有额度 ${s.idleWithQuota}, 额度用完 ${s.quotaOut}${s.quotaLow !== undefined ? `, 已用超过 ${PICK_USED_MAX}% ${s.quotaLow}, 额度未知 ${s.quotaUnknown}` : ""}${s.quotaSmall !== undefined ? `, 总量太小或未知 ${s.quotaSmall}` : ""}, 忙 ${s.busy}${s.reusable !== undefined ? `, 可复用 ${s.reusable}, 在干活 ${s.working}${s.pending !== undefined ? `, 待报到 ${s.pending}` : ""}` : ""}` : "";
  const pick = r.pick ?? [];
  const rows = pick.map((a, i) => `${i + 1}. [${TIER_TEXT[tierOf(a)]}] ${agentLine(a)}`);
  const ample = pick.filter(quotaAmple).length;
  const size = pick.length ? [`可派 ${pick.length}: 额度充足 ${ample}, 小额度或总量未知 ${pick.length - ample}${ample ? "" : `; ${SMALL_ONLY}`}`] : [];
  return [...(rows.length ? rows : [`没有空闲且已用不超过 ${PICK_USED_MAX}% 的 Agent`]), ...size, ...localPickLines(r), ...(head ? [head] : [])].join("\n");
}

// 本地 Agent 进候选 (#2492): 服务端 pickLocal 已按阻塞 / 离线过滤排好; 影子期只列, dispatch auto 不选
const localPickLines = (r) => (r.pickLocal?.length ? [`本地 Agent 可派 ${r.pickLocal.length} (影子, 不自动派): ${r.pickLocal.map((l) => `${l.name} [${l.line}]`).join(", ")}`] : []);

/** dispatch auto (#1158): 取服务端排序 (切点 ctx.dispatch.pick) 的第一个; 已接入空闲有额度的优先, 名字对不上不是新接的理由。 */
export async function autoAgent(p) {
  const r = await listAgents(p, { pick: true });
  const a = r.pick?.[0];
  if (!a) throw new ApiError(0, `${localPickLines(r).map((s) => `${s}; `).join("")}没有空闲且已用不超过 ${PICK_USED_MAX}% 的 Agent 可派 (额度未知与总量太小的不自动派)${r.stats ? ` (共 ${r.stats.total} 个, 忙 ${r.stats.busy}, 额度用完 ${r.stats.quotaOut}${r.stats.quotaLow !== undefined ? `, 已用超过 ${PICK_USED_MAX}% ${r.stats.quotaLow}, 额度未知 ${r.stats.quotaUnknown}` : ""}${r.stats.quotaSmall !== undefined ? `, 总量太小或未知 ${r.stats.quotaSmall}` : ""})` : ""}; hxaioa ctx agents --pick 看现场`);
  if (!quotaAmple(a)) note(`${SMALL_ONLY}: 选了 ${a.name}${sizeTag(a)}`);
  for (const s of localPickLines(r)) note(s);
  return a;
}

/** 改名 / 移组 (#877): ref 同 ask 的写法, body 是 {name} 或 {group, create}。 */
/** ref 是 网关/agentId 时不查列表, 否则按名字或 agentId 在可调度列表里找。 */
const refOf = async (p, ref) => (ref.includes("/") ? { gateway: ref.split("/", 2)[0], agentId: ref.split("/", 2)[1] } : pickAgent((await listAgents(p)).agents, ref));

/** 调度经桥接 (#893) 的请求体: 群必填, 议题是正整数。 */
export function bridgeBody(a, v) {
  if (!v.room) throw new ApiError(0, "缺少 --room <群>: 调度要接进哪个群 (议题再加 --topic)");
  const topic = v.topic === undefined ? undefined : Number.parseInt(String(v.topic).replace(/^#/, ""), 10);
  if (topic !== undefined && !(topic > 0)) throw new ApiError(0, "--topic 要是议题 id");
  // 来源 protocol/src/v1/ctx.ts CTX_AGENT_NAME_RE (#906 调度强制改名)
  const name = String(v.name ?? "").trim();
  if (!/^[^\s-][^-]{0,30}-[^\s-].{0,30}$/.test(name)) throw new ApiError(0, "缺少 --name 业务职位-小名 (如 网关开发-白泽): 调度会把它改成这个名字并移到 AIOA使用中/<平台>/调度中");
  // #1636 默认带工作区 (--workspace 留作兼容); 只读看看要 --readonly 明说, 服务端只认 workspace: false 加 readonly: true
  if (v.readonly && v.workspace) throw new ApiError(0, "--readonly 与 --workspace 只能选一个");
  return { gateway: a.gateway, agentId: a.agentId, room: String(v.room), ...(topic ? { topic } : {}), name, ...(v.readonly ? { workspace: false, readonly: true } : { workspace: true }) };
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
export async function postDispatch(p, body, cid) {
  const key = cidArg(cid);
  return { ...(await call(p, "POST", PATH_DISPATCH, { ...body, cid: key }, { timeoutMs: SEND_TIMEOUT_MS, retry5xx: false })), cid: key };
}

/** 去重键 (#998): 不给就每次一个, 给了要 1 到 CID_MAX 字; 脚本重跑要幂等就传同一个。 */
export function cidArg(cid) {
  if (cid === undefined) return randomUUID();
  if (!cid || String(cid).length > CID_MAX) throw new ApiError(0, `--cid 要是 1 到 ${CID_MAX} 字`);
  return String(cid);
}

/** 回执尾巴 (#998): 同 cid 重复的标出来, 调度方据此知道这次没有再发; cid 在 --json 里。 */
export const receipt = (r, what) => (r.dup ? ` (同 cid ${r.cid} 已${what}过, 未重${what})` : "");

const getReply = (p, id, io, wait = 0) => io.call(p, "GET", `${PATH_DISPATCH}/${enc(id)}${wait > 0 ? `?wait=${wait}` : ""}`, undefined, wait > 0 ? { timeoutMs: longPollTimeout(wait) } : undefined);

/** WS 不通 (或服务端不推 ctx_ask) 时: 同一接口带 ?wait= 挂起, 服务端这条有回复才回; 回应没有 waited 的旧服务端才按旧退避等。 */
function pollReply(p, messageId, until, io) {
  let gap = POLL_MS;
  return pollLoop({
    step: async () => {
      const r = await getReply(p, messageId, io, Math.min(ASK_WAIT_MAX_S, Math.ceil((until - Date.now()) / 1000)));
      const left = until - Date.now();
      if (!r.pending || left <= 0) return { done: r };
      const wait = r.waited ? 0 : Math.min(gap, left);
      gap = Math.min(POLL_MAX_MS, gap * 2);
      return { wait };
    },
  });
}

/**
 * 等回复 (#1169): 订 /ctx/stream 的 ctx_ask 帧 (kind=ask_reply), 每次连上 (含重连) 先取一次对账, 收到这条的帧再取一次, 不按秒轮询;
 * 连不上或服务端不推 (hello 没有 ask) 退回 pollReply; 到点还没回复再取一次照旧返回 pending。ask, reply 与 MCP gateway_ask 共用。
 * 有 VPS 读副本时 (#1837) 先去 CF 取一次 (同 WS 连上时的对账), 还没回复就长轮询副本的回复到, 到了再取; 副本答不了当次改开 CF 的 WS。
 */
export async function waitReply(p, messageId, seconds, io = { call, ws: viaWs, relay: viaRelayAsk }) {
  const until = Date.now() + seconds * 1000;
  let why;
  if (io.relay && (await p.relay?.usable())) {
    let got = await getReply(p, messageId, io);
    if (!got.pending) return got;
    why = await io.relay(p, messageId, until, async () => ((got = await getReply(p, messageId, io)), !got.pending));
    if (why === "stop") return got.pending ? getReply(p, messageId, io) : got;
  }
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), Math.max(0, until - Date.now()));
  let last = null;
  let err = null;
  let legacy = false;
  let chain = Promise.resolve();
  const check = () =>
    (chain = chain
      .then(async () => {
        if (ctl.signal.aborted) return;
        last = await getReply(p, messageId, io);
        if (!last.pending) ctl.abort();
      })
      .catch((e) => ((err = e), ctl.abort())));
  const on = {
    onHello: (h) => (h.ask ? void check() : ((legacy = true), ctl.abort())),
    onBatch: async () => {},
    onAsk: async (e) => (bareId(e?.messageId ?? "") === bareId(messageId) ? check() : undefined),
  };
  let how;
  try {
    how = await io.ws(p, {}, { kind: ASK_KIND }, { ...on, why, caller: "ask" }, ctl.signal);
  } finally {
    clearTimeout(timer);
  }
  await chain;
  if (err) throw err;
  if (last && !last.pending) return last;
  if (how === "fallback" || legacy) return pollReply(p, messageId, until, io);
  return getReply(p, messageId, io);
}

function settle(r, v) {
  if (v.json) out(JSON.stringify(r, null, 2));
  else out(replyText(r));
  if (r.pending) process.exitCode = EXIT_PENDING;
}

export const DISPATCH_SUB = {
  async agents(p, v) {
    // 带额度的列表到点没回 (#1033 片5): 先出不带额度的列表 (快), 额度标未知; --full 要靠额度筛, 不降级
    const r = await listAgents(p, v).catch(async (e) => {
      if (!v.quota || v.full || !e.data?.network) throw e;
      const bare = await listAgents(p, { ...v, quota: false });
      return { ...bare, agents: bare.agents.map((a) => ({ ...a, quotaError: "未知 (额度接口超时)" })), errors: [...(bare.errors ?? []), { gateway: "*", error: `额度未知: ${e.message}` }] };
    });
    if (v.json) return out(JSON.stringify(r, null, 2));
    if (v.pick) {
      out(pickLines(r));
      for (const e of r.errors ?? []) note(`网关 ${e.gateway} 取不到: ${e.error}`);
      return;
    }
    const none = v.group || v.full || v.platform ? `没有符合条件的 Agent${v.group ? `; 分组有: ${groupPaths(r.groups ?? []).join(", ")}` : ""}` : "颁发人的网关里没有 Agent";
    const tree = v.flat ? null : agentTree(r);
    out(r.agents.length ? (tree ?? flatLines(r)) : none);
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
    // auto (#1158): 不点名, 取排序第一个 (已接入空闲有额度的优先), 照旧改成 --name
    const origin = ref === AUTO ? await autoAgent(p) : await refOf(p, ref);
    bridgeBody(origin, v);
    if (ref === AUTO) note(`auto 选了 ${origin.name} (${origin.gateway}/${origin.agentId}) [${TIER_TEXT[tierOf(origin)]}]`);
    // 失败或没在 --confirm 秒内报到就按原因重试, auto 时换下一个 (先同组, #1158; #998 片2, 切点 agent.dispatch.fail); 同一个 Agent 重试沿用 cid, 换人用新 cid
    const cids = new Map([[`${origin.gateway}/${origin.agentId}`, cidArg(v.cid)]]);
    const send = async (a) => {
      const key = `${a.gateway}/${a.agentId}`;
      if (!cids.has(key)) cids.set(key, cidArg());
      const b = { ...bridgeBody(a, v), cid: cids.get(key), ...(ref === AUTO ? { auto: true } : {}) };
      return { body: b, res: { ...(await call(p, "POST", PATH_DISPATCH_BRIDGE, b, { timeoutMs: SEND_TIMEOUT_MS, retry5xx: false })), cid: b.cid } };
    };
    const confirm = Number.parseInt(v.confirm ?? "0", 10);
    // 点名 (#1929) 只认这一个人: 不换人, 服务端也不让给议题里的别人; auto 才换人, 服务端接前按同一判据核额度
    const { body, res: r, attempts } = await dispatchWithFailover(p, origin, { send, confirm: confirm > 0 ? confirm : 0, log: note, named: ref !== AUTO });
    if (v.json) return out(JSON.stringify({ ...r, attempts }, null, 2));
    const where = body.topic ? `议题 #${body.topic}` : `群 ${body.room}`;
    // #1853: 同议题已有别人接着就复用它, 服务端没接新人
    if (r.reused?.name) return out(`${where} 已有 ${r.reused.name} (${HELD_TEXT[r.reused.state] ?? r.reused.state}), 复用它, 没有新接入; 要派活请在${body.topic ? "议题" : "群"}里 @ 它`);
    if (r.reused) return out(`已复用 ${r.grant.name} (ctx:${r.grant.id}${r.reused.from ? `, 原议题 #${r.reused.from}` : ", 原在群里待命"}) 接进${where}${receipt(r, "派")}, 没接新人没改名; 在${where}里 @ 它派活`);
    if (r.placed) out(`已移到 ${r.placed.path.join("/")}, 改名 ${r.placed.name}`);
    out(`已把 ${r.grant.name} (ctx:${r.grant.id}) 接进${where}${receipt(r, "派")}, 接入说明已直送它本人; 它报到后在${where}里 @ 它派活, 议题结了用 hxaioa ctx release ${r.grant.id} room 让它回群`);
  },
  async release(p, v, [id, action]) {
    if (!id || !RELEASE_ACTIONS.includes(action)) throw new ApiError(0, "用法: hxaioa ctx release <令牌id> room|revoke");
    const r = await call(p, "POST", pathRelease(id), { action });
    if (v.json) return out(JSON.stringify(r, null, 2));
    out(action === "room" ? `${id} 已回到群里待命, 下次群里 @ 它时新开对话` : `${id} 已删除 (连不上工作区想重新接, 用 hxaioa ctx reconnect ${id})`);
  },
  async reconnect(p, v, [ref]) {
    if (!ref && !v.stale) throw new ApiError(0, RECONNECT_USAGE);
    const { bridges } = await call(p, "GET", `${PATH_CTX}/bridges`);
    const pick = v.stale ? bridges.filter((b) => b.wsBlock) : bridges.filter((b) => b.id === ref || same(b.name, ref));
    if (!pick.length) return out(v.stale ? "没有工作区不通的接入" : `找不到 ${ref}; hxaioa ctx bridges 看令牌 id`);
    const done = [];
    for (const b of pick) {
      try {
        // 一次重开要等网关新开对话并送达接入说明 (同 dispatch 的 SEND_TIMEOUT_MS), 不自动重试: 旧令牌第一次就收回了, 重试只会撞 404
        done.push(await call(p, "POST", pathReconnect(b.id), {}, { timeoutMs: SEND_TIMEOUT_MS, retry5xx: false, retries: 0 }));
        if (!v.json) out(reconnectLine(done.at(-1)));
      } catch (e) {
        done.push({ old: b.id, name: b.name, error: e.message });
        if (!v.json) note(`${b.name} (ctx:${b.id}): ${e.message}`);
      }
    }
    if (v.json) out(JSON.stringify({ reconnected: done }, null, 2));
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
      return out(`已发给 ${ref} (messageId ${sent.messageId}${sent.projectId ? `, 对话 ${sent.projectId}` : ""})${receipt(sent, "发")}; 取回复: hxaioa ctx reply ${sent.messageId}`);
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
