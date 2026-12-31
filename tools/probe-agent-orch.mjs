// 跨 CLI 编排 (#192, 对齐 t3code 的 orchestrator MCP: orchestrator_capabilities / delegate_task / task_status / task_cancel):
// 探针给每个主会话挂一个 stdio MCP 服务 (probe-agent-orch-mcp.mjs), 主 Agent 自己决定派谁: 在同一目录用另一个已配置的实例开子会话。
// 子会话是普通会话 (info.parent 指向父会话, 网页照常能看能审批), 它不再挂编排工具 (子 Agent 自己干活, 不再往下派)。
// 结果回流: wait_agent 等到了直接作为工具结果返回; 没人等的, 在父会话空闲时发一条 "子 Agent 完成" 消息唤醒它 (t3code: completion wakes the parent)
// 子任务状态与结果存在子会话 info.orchKid (随会话索引落盘), 探针重启后照样能 orch/list, wait_agent; 子进程中途退出记为出错并唤醒父会话
import http from "node:http";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { notReady, queuePush } from "./probe-agent-queue.mjs";
import { ST, HANDOFF, M, JSONRPC } from "./probe-agent-const.mjs";
import { ORCH_ENV_TOKEN, ORCH_ENV_URL, ORCH_OP, ORCH_PATH, ORCH_TOKEN_HEADER } from "./probe-agent-orch-mcp.mjs";
import { say } from "./probe-agent-prompts.mjs";
import { ckptHx } from "./probe-agent-ckpt.mjs";

const MCP_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "probe-agent-orch-mcp.mjs");
export const ORCH_SERVER = "hx-orch";
// 唤醒父会话那条消息的 _meta 键: { children: [子会话 id] }, 网页 / 交接记录据此认出它不是用户打的字
export const ORCH_META = "hxOrch";
const LOCAL = "127.0.0.1";
const T = { list: "list_agents", spawn: "spawn_agent", send: "send_agent", wait: "wait_agent", cancel: "cancel_agent" };
// 子任务状态
export const K = { running: "running", waiting: "waiting_approval", done: "done", error: "error", cancelled: "cancelled" };
const WAIT_DEFAULT_SEC = 30;
// Codex 的 MCP 工具默认 60 秒超时, 留余量
const WAIT_MAX_SEC = 50;
const RESULT_MAX = 8_000;
const TASK_MAX = 60_000;
const BODY_MAX = 256 * 1024;
const MODELS_MAX = 12;
const RUNNING_MAX = 6;
const STR = { type: "string" };
const CUT = "…";
// 子会话 info 里存子任务状态的键 (网页不下发, 见 publicInfo)
export const ORCH_KID_KEY = "orchKid";
const TXT_RESTARTED = "探针重启, 子 Agent 这一轮被中断";
const TXT_EXITED = "子 Agent 进程意外退出";
const P = "probe-orch";

const clip = (s, n) => (typeof s === "string" && s.length > n ? s.slice(0, n) + CUT : s);
const str = (v) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

export async function createOrch(ctx, { enabled = process.env.AIOA_AGENT_ORCH !== "0" } = {}) {
  // 子会话 id -> 子任务 { id, parent, status, result, err, delivered, turns, cancelled }
  const kids = new Map();
  // 主会话 id <-> MCP 令牌 (探针重启后 Agent 进程也重开, 令牌随之重发)
  const tokens = new Map();
  const bySid = new Map();
  const waiters = new Set();

  // 探针重启: 从 info.parent 与 info.orchKid 认回子会话; 当时还在跑的那一轮已随探针中断, 记为出错, 等父会话取
  for (const s of ctx.sessions.values()) {
    if (!s.info.parent?.sid) continue;
    const saved = s.info[ORCH_KID_KEY];
    const k = saved ? { ...kid(s.id, s.info.parent.sid), ...saved } : kid(s.id, s.info.parent.sid, K.done, true);
    if (k.status === K.running || k.status === K.waiting) Object.assign(k, { status: K.error, err: TXT_RESTARTED, delivered: false });
    kids.set(s.id, k);
    save(k, false);
  }
  if (kids.size) ctx.persistIndex?.();

  function kid(id, parent, status = K.running, delivered = false) {
    return { id, parent, status, result: undefined, err: undefined, delivered, turns: 0, cancelled: false };
  }

  // 子任务状态写回子会话 info (cancelled 只在一轮内有意义, 不存); now = 立刻落盘
  function save(k, now = true) {
    const s = ctx.sessions.get(k.id);
    if (!s) return;
    s.info[ORCH_KID_KEY] = { status: k.status, ...(k.result ? { result: k.result } : {}), ...(k.err ? { err: k.err } : {}), delivered: k.delivered, turns: k.turns };
    if (now) ctx.persistIndex?.();
  }

  const server = http.createServer((req, res) => {
    const reply = (code, body) => res.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(body));
    const sid = bySid.get(String(req.headers[ORCH_TOKEN_HEADER] ?? ""));
    if (req.method !== "POST" || req.url !== ORCH_PATH) return reply(404, { ok: false, err: "不存在" });
    if (!sid) return reply(403, { ok: false, err: "令牌不对 (会话已关闭?)" });
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > BODY_MAX) req.destroy();
      else chunks.push(c);
    });
    req.on("end", () => {
      let body;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        return reply(400, { ok: false, err: "不是 JSON" });
      }
      dispatch(sid, body).then(
        (r) => reply(200, { ok: true, r }),
        (e) => reply(200, { ok: false, err: e.message }),
      );
    });
  });
  if (enabled) await new Promise((resolve) => server.listen(0, LOCAL, resolve));
  const url = enabled ? `http://${LOCAL}:${server.address().port}${ORCH_PATH}` : "";

  function dispatch(sid, body) {
    switch (body?.op) {
      case ORCH_OP.info:
        return Promise.resolve({ instructions: say(P, "instructions", { waitMax: WAIT_MAX_SEC }) });
      case ORCH_OP.tools:
        return Promise.resolve(tools(sid));
      case ORCH_OP.call:
        return call(sid, String(body.name ?? ""), body.args && typeof body.args === "object" ? body.args : {});
      case ORCH_OP.ctl:
        return ctl(sid, body.ctl);
      default:
        return Promise.reject(new Error(`未知操作: ${body?.op}`));
    }
  }

  // 可派的 Agent: 实例 + 记住的模型 (不为此起探测进程)
  function agents(sid) {
    const self = ctx.sessions.get(sid)?.info.instance;
    return ctx.store.instances.map((i) => {
      const o = ctx.opts?.cached?.(i.id) ?? {};
      const opt = o.configOptions?.find((c) => c.category === "model");
      const models = (opt?.options ?? o.models?.availableModels ?? []).map((m) => m.value ?? m.modelId).filter(Boolean);
      return { id: i.id, name: i.name, kind: i.kind, ...(i.model ? { defaultModel: i.model } : {}), ...(models.length ? { models: models.slice(0, MODELS_MAX) } : {}), ...(i.id === self ? { self: true } : {}) };
    });
  }

  function tools(sid) {
    const names = agents(sid).map((a) => `${a.id} (${a.name}${a.self ? ", 和你同一种" : ""})`).join(", ") || "无";
    const ids = { type: "array", items: STR, description: "子会话 id; 不填 = 你派出的所有还没交回结果的" };
    return [
      { name: T.list, description: `列出可派的 Agent (id, 名称, 种类, 可选模型) 和你已派出的子 Agent 及状态。`, inputSchema: { type: "object", properties: {} } },
      {
        name: T.spawn,
        description: `在同一个项目目录派一个子 Agent (另一种 CLI 也行) 做一块独立的工作, 立刻返回子会话 id。可选 agent: ${names}。子 Agent 看不到你的对话, task 要写全。`,
        inputSchema: {
          type: "object",
          required: ["agent", "task"],
          properties: {
            agent: { ...STR, description: `Agent 实例 id, 见 ${T.list}` },
            task: { ...STR, description: "交给它的完整任务: 目标, 相关文件, 约束, 完成标准" },
            title: { ...STR, description: "网页上显示的短标题" },
            model: { ...STR, description: "模型 id, 不填用该 Agent 的默认" },
            mode: { ...STR, description: "权限模式 id, 不填用该 Agent 的默认" },
            wait: { type: "boolean", description: `true = 顺便等它最多 ${WAIT_DEFAULT_SEC} 秒` },
          },
        },
      },
      { name: T.send, description: "给子 Agent 追加一条消息 (它正忙就排队, 这一轮结束后发)", inputSchema: { type: "object", required: ["id", "message"], properties: { id: STR, message: STR } } },
      {
        name: T.wait,
        description: `等子 Agent 这一轮做完并取回结果 (最多 ${WAIT_MAX_SEC} 秒, 没完返回当前状态, 子 Agent 继续跑)`,
        inputSchema: { type: "object", properties: { ids, timeoutSec: { type: "number", description: `默认 ${WAIT_DEFAULT_SEC}, 最多 ${WAIT_MAX_SEC}` } } },
      },
      { name: T.cancel, description: "停止子 Agent 当前这一轮", inputSchema: { type: "object", required: ["id"], properties: { id: STR } } },
    ];
  }

  async function call(sid, name, a) {
    switch (name) {
      case T.list:
        return { self: { sid, agent: ctx.sessions.get(sid)?.info.agent }, agents: agents(sid), children: children(sid) };
      case T.spawn:
        return spawn(sid, a);
      case T.send:
        return sendTo(sid, a);
      case T.wait:
        return wait(sid, Array.isArray(a.ids) ? a.ids.map(String) : null, a.timeoutSec);
      case T.cancel: {
        const { k, s } = own(sid, a.id);
        if (s.turn) {
          k.cancelled = true;
          s.cancelPerms();
          s.startCancel();
        }
        return view(k);
      }
      default:
        throw new Error(`没有这个工具: ${name}`);
    }
  }

  // 取消 / 续跑 (#2419, 切点 agent.local.ctl 的探针一侧): cancel 停这个会话当前一轮 (同网页停止); resume 只认本会话或它派出的子会话, 先回到检查点 (ckpt/revert) 再 session/resume
  async function ctl(sid, c) {
    if (c?.op === "cancel") {
      const s = ctx.sess(sid);
      const running = !!s.turn;
      // 同网页停止: 未决审批答 cancelled, 起停止超时, 再给 Agent 发 ACP session/cancel 通知
      if (running) (s.cancelPerms(), s.startCancel(), s.live() && s.proc.write({ jsonrpc: JSONRPC, method: M.cancel, params: { sessionId: s.info.acpSid } }));
      return { op: "cancel", sid, running };
    }
    if (c?.op !== "resume") throw new Error(`未知指令: ${c?.op}`);
    const target = String(c.session ?? "");
    if (target !== sid && kids.get(target)?.parent !== sid) throw new Error("只能续跑本会话或它派出的子会话");
    const s = ctx.sess(target);
    const reverted = c.checkpoint !== undefined ? await ckptHx(ctx, "ckpt/revert", { sid: target, seq: c.checkpoint }) : undefined;
    await ctx.resume(s);
    return { op: "resume", sid: target, ...(reverted ? { reverted: reverted.seq, files: reverted.files.length } : {}) };
  }

  /** 会话里 Agent 进程的环境 (#2419): 同 MCP 那份编排端点与会话令牌, 它跑的 hxaioa ctx listen 据此认出自己在 ACP 会话里。 */
  function procEnv(s) {
    const [srv] = servers(s);
    return srv ? Object.fromEntries(srv.env.map((e) => [e.name, e.value])) : {};
  }

  function own(sid, id) {
    const k = kids.get(String(id ?? ""));
    if (!k || k.parent !== sid) throw new Error(`不是你派出的子 Agent: ${id}`);
    return { k, s: ctx.sess(k.id) };
  }

  const children = (sid) => [...kids.values()].filter((k) => k.parent === sid).map(view);

  // 子 Agent 进程中途退出 (没有回包结束这一轮): 记为出错
  function settle(k) {
    const s = ctx.sessions.get(k.id);
    if (k.status === K.running && !s?.live() && !s?.turn) {
      Object.assign(k, { status: K.error, err: s?.info.err ?? "子会话已关闭" });
      save(k);
    }
    return k.status === K.running;
  }

  function view(k) {
    const s = ctx.sessions.get(k.id);
    settle(k);
    let status = k.status;
    if (status === K.running && s?.perms.size) status = K.waiting;
    const r = { id: k.id, agent: s?.info.agent, title: s?.info.title, status };
    if (k.result !== undefined && status !== K.running) r.result = k.result;
    if (k.err) r.err = k.err;
    return r;
  }

  async function spawn(sid, a) {
    const parent = ctx.sess(sid);
    const task = str(a.task);
    if (!task) throw new Error("需要 task");
    if (task.length > TASK_MAX) throw new Error(`task 太长 (最多 ${TASK_MAX} 字)`);
    const inst = ctx.instance(String(a.agent ?? ""));
    const running = [...kids.values()].filter((k) => k.parent === sid && settle(k)).length;
    if (running >= RUNNING_MAX) throw new Error(`同时最多 ${RUNNING_MAX} 个子 Agent 在跑, 先等或停掉一些`);
    const title = clip(str(a.title) ?? task.split("\n")[0], 60);
    const info = await ctx.createSession({ instance: inst.id, cwd: parent.info.cwd, title, model: str(a.model), mode: str(a.mode), parent: { sid, agent: parent.info.agent } });
    const k = kid(info.id, sid);
    kids.set(k.id, k);
    save(k);
    const s = ctx.sess(info.id);
    // 开场说明对时间线隐藏 (同交接记录的 _meta), 用户看到的是 task 原文
    const head = say(P, "child", { parent: parent.info.agent });
    s.send([{ type: "text", text: head, _meta: { [HANDOFF.meta]: true } }, { type: "text", text: task }]);
    if (a.wait === true) return (await wait(sid, [k.id], WAIT_DEFAULT_SEC)).children[0];
    return { ...view(k), next: `完成后会以消息回到你这里; 现在需要结果就调 ${T.wait}` };
  }

  async function sendTo(sid, a) {
    const { k, s } = own(sid, a.id);
    const text = str(a.message);
    if (!text) throw new Error("需要 message");
    if (!s.live()) await ctx.resume(s);
    const blocks = [{ type: "text", text }];
    k.status = K.running;
    k.delivered = false;
    k.cancelled = false;
    save(k);
    if (s.turn || notReady(s)) {
      s.startQ = s.startQ || notReady(s);
      queuePush(s, blocks);
    } else s.send(blocks);
    return view(k);
  }

  function wait(sid, ids, sec) {
    const list = (ids ?? [...kids.values()].filter((k) => k.parent === sid && !k.delivered).map((k) => k.id)).map((id) => own(sid, id).k);
    const ms = Math.min(Math.max(Number(sec) || WAIT_DEFAULT_SEC, 1), WAIT_MAX_SEC) * 1000;
    const finish = (timedOut) => {
      for (const k of list) if (k.status !== K.running && !k.delivered) (k.delivered = true), save(k);
      return { children: list.map(view), timedOut };
    };
    if (!list.some(settle)) return Promise.resolve(finish(false));
    return new Promise((resolve) => {
      const w = {
        check() {
          if (list.some(settle)) return false;
          clearTimeout(w.timer);
          waiters.delete(w);
          resolve(finish(false));
          return true;
        },
      };
      w.timer = setTimeout(() => (waiters.delete(w), resolve(finish(true))), ms);
      waiters.add(w);
    });
  }

  // 每轮结束时由会话调用 (endTurn 之后, 排队的下一条已发出)
  function turnEnd(s, turn, err) {
    const k = kids.get(s.id);
    if (k && !s.turn) {
      k.turns += 1;
      k.status = k.cancelled ? K.cancelled : err || s.info.state === ST.error ? K.error : K.done;
      k.result = clip(turn?.last?.trim() || k.result || "", RESULT_MAX);
      k.err = err ? (err.message ?? String(err)) : undefined;
      k.cancelled = false;
      save(k);
      for (const w of [...waiters]) w.check();
      wake(k.parent);
    }
    wake(s.id);
  }

  // 子 Agent 进程中途退出 (崩溃, 被杀; 不是关闭会话): 这一轮记为出错, 带上原因唤醒父会话
  function exited(s, err) {
    const k = kids.get(s.id);
    if (!k || k.status !== K.running) return;
    const why = typeof err === "string" ? err : err?.message;
    Object.assign(k, { status: K.error, err: why ? `${TXT_EXITED}: ${why}` : TXT_EXITED, delivered: false, cancelled: false });
    k.turns += 1;
    save(k);
    for (const w of [...waiters]) w.check();
    wake(k.parent);
  }

  // 父会话空闲时把没人取的结果作为一条消息交回 (正在跑 / 排队 / 等审批时等它这一轮结束再交)
  function wake(sid) {
    const p = ctx.sessions.get(sid);
    if (!p || !p.live() || p.turn || p.perms.size || notReady(p)) return;
    const done = [...kids.values()].filter((k) => k.parent === sid && !settle(k) && !k.delivered);
    if (!done.length) return;
    for (const k of done) (k.delivered = true), save(k, false);
    ctx.persistIndex?.();
    const body = done.map((k) => {
      const v = view(k);
      return `- ${v.agent ?? "?"} 子会话 ${v.id} (${v.title ?? ""}) [${v.status}]${v.err ? ` 错误: ${v.err}` : ""}\n${v.result || "(没有文字结果)"}`;
    });
    const text = say(P, "wake", { results: body.join("\n\n") });
    p.send([{ type: "text", text, _meta: { [ORCH_META]: { children: done.map((k) => k.id) } } }]);
  }

  // 挂给 ACP session/new 的 mcpServers; 子会话不挂
  function servers(s) {
    if (!enabled || s.info.parent) return [];
    let token = tokens.get(s.id);
    if (!token) {
      token = randomBytes(18).toString("base64url");
      tokens.set(s.id, token);
      bySid.set(token, s.id);
    }
    const env = [
      { name: ORCH_ENV_URL, value: url },
      { name: ORCH_ENV_TOKEN, value: token },
    ];
    return [{ name: ORCH_SERVER, command: process.execPath, args: [MCP_FILE], env }];
  }

  // hx orch/list { sid }: 网页看这个会话的父会话, 它自己作为子 Agent 的状态 (self), 派出的子会话
  function hx(m, p) {
    if (m !== "orch/list") throw new Error(`未知方法: ${m}`);
    const s = ctx.sess(String(p?.sid ?? ""));
    const me = kids.get(s.id);
    return { ...(s.info.parent ? { parent: s.info.parent } : {}), ...(me ? { self: view(me) } : {}), children: children(s.id), agents: agents(s.id) };
  }

  return {
    enabled,
    servers,
    procEnv,
    turnEnd,
    exited,
    hx,
    close() {
      for (const w of waiters) clearTimeout(w.timer);
      waiters.clear();
      if (enabled) server.close();
    },
  };
}
