// 本地 Agent 适配器 (#2419): ctx status 上报 working / blocked / caps / quota, ctx ctl 给本地 Agent 发取消 / 续跑, ctx listen 收到 ctl 帧时经切点 agent.local.ctl 交出
import { ApiError, call } from "./http.mjs";
import { PATH_CTX_CTL, PATH_CTX_STATUS } from "./paths.gen.mjs";

export const POINT_LOCAL_CTL = "agent.local.ctl";
// 来源 protocol/src/v1/agent-local.ts FRAME_CTL / AGENT_BLOCKED_REASONS / AGENT_BLOCKED_LABEL
export const FRAME_CTL = "ctl";
const BLOCKED = ["auth", "quota", "need_human", "dep"];
// Agent GUI 探针给会话里的 Agent 进程的编排端点 (tools/probe-agent-orch-mcp.mjs ORCH_ENV_URL / ORCH_ENV_TOKEN / ORCH_TOKEN_HEADER), 有它就是 ACP 会话
export const ORCH_ENV_URL = "HX_ORCH_URL";
export const ORCH_ENV_TOKEN = "HX_ORCH_TOKEN";
const ORCH_TOKEN_HEADER = "x-hx-orch";
const ORCH_OP_CTL = "ctl";
const QUICK_MS = 5000;
const out = (s) => process.stdout.write(`${s}\n`);
const json = (o) => out(JSON.stringify(o, null, 2));
const bad = (m) => new ApiError(0, m);

/** 时间: 毫秒时间戳, ISO 时间, 或今天 (本机时区) 的 HH:MM。 */
export function whenOf(s, now = new Date()) {
  if (s === undefined) return undefined;
  if (/^\d{10,}$/.test(String(s))) return Number(s);
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(s));
  if (m) return new Date(now.getFullYear(), now.getMonth(), now.getDate(), Number(m[1]), Number(m[2])).getTime();
  const t = Date.parse(String(s));
  if (Number.isNaN(t)) throw bad(`时间认不出: ${s} (写毫秒时间戳, ISO 时间或 HH:MM)`);
  return t;
}

/** 命令行参数拼成上报体 (同协议 CtxStatusReq); 什么都没给时报用法。 */
export function statusBody(v, now = Date.now(), env = process.env) {
  const body = {};
  if (v.idle) body.working = null;
  else if (v.phase) {
    const pr = v.progress ? /^(\d+)\/(\d+)$/.exec(String(v.progress)) : null;
    if (v.progress && !pr) throw bad("--progress 写成 done/total, 如 3/5");
    body.working = { phase: String(v.phase), ...(v.task ? { task: String(v.task) } : {}), ...(pr ? { progress: { done: Number(pr[1]), total: Number(pr[2]) } } : {}), ts: now };
  }
  if (v.unblock) body.blocked = null;
  else if (v.blocked) {
    if (!BLOCKED.includes(v.blocked)) throw bad(`--blocked 只能是 ${BLOCKED.join(" / ")}`);
    const until = whenOf(v.until);
    body.blocked = { reason: v.blocked, ...(v.detail ? { detail: String(v.detail) } : {}), ...(until ? { until } : {}) };
  }
  if (v.product) body.caps = { models: v.models ? String(v.models).split(",").filter(Boolean) : [], runTests: !!v["run-tests"], writeRepo: !!v["write-repo"], product: String(v.product) };
  if (v["quota-left"] !== undefined) {
    const reset = whenOf(v["quota-reset"]);
    body.quota = { left: v["quota-left"] === "unknown" ? null : Number(v["quota-left"]), ...(reset ? { resetAt: reset } : {}) };
  }
  if (v.ack) body.ack = String(v.ack).split(",").filter(Boolean);
  if (!Object.keys(body).length) throw bad("ctx status 至少给一项: --phase / --idle / --blocked / --unblock / --product / --quota-left / --ack");
  // 带群 (#2544): 那个群的成员栏跟着亮, 要人时 "需要我" 点开去那里; 不写时取 ctx listen 触发时给的群 (AIOA_CTX_ROOM)
  const room = v.room ?? env.AIOA_CTX_ROOM;
  if (room) body.room = String(room);
  return body;
}

/** ctx ctl 的位置参数: <令牌 id|名字> cancel [--thread id] | resume <会话> [--checkpoint seq]。 */
export function ctlBody(v, [to, op, session]) {
  if (!to || !op) throw bad("用法: hxaioa ctx ctl <令牌 id|名字> cancel [--thread id] | resume <会话> [--checkpoint seq]");
  if (op === "cancel") return { to, ctl: { op, ...(v.thread ? { thread: String(v.thread) } : {}) } };
  if (op !== "resume") throw bad(`ctl 只有 cancel / resume, 没有 ${op}`);
  if (!session) throw bad("resume 要给会话 id");
  return { to, ctl: { op, session, ...(v.checkpoint !== undefined ? { checkpoint: String(v.checkpoint) } : {}) } };
}

/** 触发包里的指令正文 (不是 ACP 会话时交给 Agent 自己处理; 处理完用 ctx status --ack 回执)。 */
export function ctlText(f) {
  const c = f.ctl;
  const what = c.op === "cancel" ? `取消${c.thread ? ` (线程 ${c.thread})` : ""}: 停下当前这件, 收尾后回执` : `续跑: 回到会话 ${c.session}${c.checkpoint ? ` 的检查点 ${c.checkpoint}` : ""} 接着干`;
  return `ctl=${f.id} op=${c.op}\n## 指令\n${what}\n回执: hxaioa ctx status --ack ${f.id} (做不了就 --blocked <原因> --detail <一句话>)\n`;
}

/**
 * 切点 agent.local.ctl 的 CLI core: 在 Agent GUI 的 ACP 会话里 (有编排端点) 交给探针转 session/cancel 或 ckpt/revert + session/resume, 回 { via: "acp" };
 * 不是 ACP 会话 (或探针不认这个操作) 回 { via: "packet", text } 由调用方像触发包一样交给 Agent。
 */
export async function ctlApply(f, env = process.env, fetchImpl = fetch) {
  const url = env[ORCH_ENV_URL];
  if (url && env[ORCH_ENV_TOKEN]) {
    try {
      const res = await fetchImpl(url, { method: "POST", headers: { "content-type": "application/json", [ORCH_TOKEN_HEADER]: env[ORCH_ENV_TOKEN] }, body: JSON.stringify({ op: ORCH_OP_CTL, ctl: f.ctl }), signal: AbortSignal.timeout(QUICK_MS) });
      const r = await res.json();
      if (r?.ok) return { via: "acp", result: r.r };
      process.stderr.write(`ACP 会话没接下指令 (${r?.err ?? res.status}), 改写进触发包\n`);
    } catch (e) {
      process.stderr.write(`ACP 编排端点连不上 (${e.message}), 改写进触发包\n`);
    }
  }
  return { via: "packet", text: ctlText(f) };
}

/** 交出 ctl 帧后回执 (从服务端信箱移除); 失败只提醒, 下次连上会再补投一次。 */
export async function ctlAck(cfg, id) {
  try {
    await call(cfg, "POST", PATH_CTX_STATUS, { ack: [id] });
  } catch (e) {
    process.stderr.write(`指令 ${id} 回执没发出去 (${e.message}), 下次 listen 连上会再收到一次\n`);
  }
}

// ctx 用法里本地 Agent 两条 (接在 hxaioa ctx 用法末尾)
export const LOCAL_USAGE = `  hxaioa ctx status [--room 群] [--phase 阶段 [--task 文字] [--progress 3/5] | --idle] [--blocked auth|quota|need_human|dep [--detail 文字] [--until HH:MM|时间] | --unblock]
                    [--product 产品 [--models a,b] [--run-tests] [--write-repo]] [--quota-left n|unknown [--quota-reset 时间]] [--ack 指令id,...]
                                   本地 Agent 上报状态 (#2419): 在做哪一步, 卡在哪 (没登录, 没额度, 要人, 等依赖), 能做什么, 额度; 人员池与 --room 那个群的成员栏按它显示, 阻塞的不派活, 要人进 "需要我"
  hxaioa ctx ctl <令牌 id|名字> cancel [--thread id] | resume <会话> [--checkpoint seq]
                                   给同一接入人的本地 Agent 发取消 / 续跑 (#2419, 要 dispatch 权限): 在线的 ctx listen 马上收到, 离线的上线补投;
                                   它在 Agent GUI 的 ACP 会话里时 listen 转 session/cancel 或 回到检查点 + session/resume, 否则把指令当触发包交给它, 处理完 ctx status --ack 回执`;

export const LOCAL_SUB = {
  async status(cfg, v) {
    const r = await call(cfg, "POST", PATH_CTX_STATUS, statusBody(v));
    if (v.json) return json(r);
    out(`已上报${r.inbox ? `, 信箱里还有 ${r.inbox} 条没回执的指令` : ""}`);
  },
  async ctl(cfg, v, args) {
    const r = await call(cfg, "POST", PATH_CTX_CTL, ctlBody(v, args));
    if (v.json) return json(r);
    out(`指令 ${r.id} 已${r.delivered ? "推给在线的" : "放进信箱, 等它上线 ctx listen 补投给"} ${r.to}${r.inbox > 1 ? ` (信箱共 ${r.inbox} 条)` : ""}`);
  },
};
