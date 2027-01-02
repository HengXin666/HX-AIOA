// 一个 Agent 会话: 子进程, ACP 握手, 消息路由与日志, 权限请求, 轮跟踪与统计
import { AcpProc, ClientSide, RpcError, RPC_ERR } from "./probe-agent-acp.mjs";
import { buildCard, promptText, Stats } from "./probe-agent-card.mjs";
import { gitBranch } from "./probe-agent-hx.mjs";
import { handoffDone, keepTitle, withHandoff } from "./probe-agent-handoff.mjs";
import { notReady, queueNext, queuePush, readyDrain } from "./probe-agent-queue.mjs";
import { headlessAuthErr, startCancel, queueBusy, holdUntilReady, webAnswers, errInfo, seedUsage, usageNewProc, trackUsage, addTurnUsage, sameAsCurrent, replyCurrent, webAsk, webReply, agentTermV2, ACP2_CAPS } from "./probe-agent-runtime.mjs";
import { adaptPrompt, agentTermUpdate, agentTermOutput, agentTermFromLog, dropAttachments } from "./probe-agent-media.mjs";
import { ckptTurn } from "./probe-agent-ckpt.mjs";
import {
  M, U, ST, JSONRPC, DIR_IN, DIR_OUT, CLIENT_INFO, INIT_TIMEOUT_MS, NEW_TIMEOUT_MS, EDIT_KINDS, OUTCOME_SELECTED,
  OUTCOME_CANCELLED, KIND_REJECT_ONCE, BY_AGENT, BY_DESKTOP, USAGE_LIMIT, USAGE_LIMIT_RE, AUTH_REQUIRED, ACP_AUTH_CODE, AUTH_RE,
  AUTH_TIMEOUT_MS, META_UPDATES, HANDOFF, REASON_RESUME_FAILED,
} from "./probe-agent-const.mjs";

const TITLE_MAX = 60;
const PROTOCOL_VERSION = 1;
// 按实例开关如实声明: 关掉的能力不声明, ClientSide 也不接对应请求 (回 "客户端不支持")
const clientCaps = (inst) => ({ fs: { readTextFile: inst?.fs !== false, writeTextFile: inst?.fs !== false }, terminal: inst?.terminal !== false, ...ACP2_CAPS });

const NPX_BROKEN_RE = /Missing optional dependency @openai\/codex/;
const TXT_NPX_BROKEN = "Codex 适配器的 npx 缓存不完整 (上次下载被打断): 删掉 ~/.npm/_npx 下含 @openai/codex 的目录后重试, 或在实例环境变量里设 CODEX_PATH 指向本机 codex";
const errText = (e) => (USAGE_LIMIT_RE.test(e?.message ?? "") ? `${USAGE_LIMIT}: ${e.message}` : NPX_BROKEN_RE.test(e?.message ?? "") ? TXT_NPX_BROKEN : e?.message ?? String(e));
const isAuthErr = (e) => e?.code === ACP_AUTH_CODE || AUTH_RE.test(e?.message ?? "");

// session/new (或恢复) 时 Agent 要求先登录: methods 是 initialize 回的 authMethods 原样; 进程留着等 agent/authenticate
export class AuthRequired extends Error {
  constructor(message, methods) {
    super(message);
    this.code = AUTH_REQUIRED;
    this.methods = methods;
  }
}

export class Session {
  // core: 主模块提供的广播与 Hub 接口; info: 持久化的 SessionInfo (+ acpSid, model)
  constructor(core, info, log) {
    this.core = core;
    this.info = info;
    this.log = log;
    this.proc = null;
    this.side = null;
    this.perms = new Map();
    this.fromClients = new Map();
    this.agentReqs = new Set();
    this.tools = new Map();
    this.turn = null;
    this.loading = false;
    // 客户端请求的探针 id 从日志 seq 往后编, 探针重启后也不会和日志里旧的撞
    this.pn = log.seq;
    this.rn = 0;
    this.branch = undefined;
    this.init = null;
    this.authWait = null;
    this.stats = new Stats(core.store.calib, () => `${this.info.instance}/${this.info.model ?? ""}`);
    seedUsage(this);
  }

  get id() {
    return this.info.id;
  }

  live() {
    return !!this.proc && !this.proc.exited;
  }

  record(dir, m, own) {
    const entry = this.log.append(dir, m);
    this.core.record(this, entry, own);
    return entry;
  }

  set(patch) {
    // err 变了就重算结构化部分 (额度用完时的恢复时间)
    if ("err" in patch) patch.errInfo = errInfo(patch.err);
    Object.assign(this.info, patch, { updated: Date.now() });
    this.core.info(this);
  }

  async start(inst, { resume = false, mode, model, config } = {}) {
    this.authWait = null;
    usageNewProc(this);
    this.set({ state: ST.starting, err: undefined });
    const caps = clientCaps(inst);
    this.side = new ClientSide(this.info.cwd, { fs: caps.fs.readTextFile, terminal: caps.terminal });
    const proc = new AcpProc({ cmd: inst.cmd, args: inst.args, env: { ...inst.env, ...this.core.orch?.()?.procEnv?.(this) }, cwd: this.info.cwd, onRecord: (d, m) => this.record(d, m) });
    this.proc = proc;
    proc.on("message", (m) => this.onAgent(m));
    proc.on("exit", ({ err }) => this.onExit(proc, err));
    // 分支也进会话信息 (左栏分支徽标)
    gitBranch(this.info.cwd).then((b) => ((this.branch = b), b && b !== this.info.branch && this.set({ branch: b })));
    try {
      this.init = await proc.request(M.init, { protocolVersion: PROTOCOL_VERSION, clientCapabilities: caps, clientInfo: CLIENT_INFO }, INIT_TIMEOUT_MS);
    } catch (e) {
      throw this.fail(proc, e);
    }
    return this.open(inst, { resume, mode, model, config });
  }

  // initialize 之后: 新建 / 恢复 ACP 会话; 要求登录时抛 AuthRequired 并留着进程
  async open(inst, { resume = false, mode, model, config } = {}) {
    const proc = this.proc;
    const init = this.init ?? {};
    try {
      const caps = init?.agentCapabilities ?? {};
      const base = { cwd: this.info.cwd, mcpServers: this.core.orch?.()?.servers(this) ?? [] };
      let res;
      if (!resume) {
        res = await proc.request(M.newSession, base, NEW_TIMEOUT_MS);
        this.info.acpSid = res.sessionId;
      } else {
        res = await this.reopen(proc, caps, base);
      }
      // steering: Agent 支持 ACP 扩展 _session/steering (运行中不打断地插话)
      const cap = { agent: caps, client: clientCaps(inst), agentInfo: init?.agentInfo, authMethods: init?.authMethods, protocolVersion: init?.protocolVersion, configOptions: res?.configOptions, steering: init?._meta?.steering?.supported === true };
      this.info.caps = cap;
      if (res?.modes) this.info.modes = res.modes;
      if (res?.models) this.info.models = res.models;
      if (!resume) this.core.opts?.remember(inst.id, res);
      await this.applyDefaults(mode ?? inst.mode, model ?? inst.model, config);
      this.set({ state: ST.idle });
      readyDrain(this);
      return this.info;
    } catch (e) {
      const methods = Array.isArray(init.authMethods) ? init.authMethods : [];
      if (methods.length && isAuthErr(e) && proc && !proc.exited) {
        this.authWait = { inst, opts: { resume, mode, model, config } };
        const msg = e?.message || "Agent 需要先登录";
        this.set({ state: ST.error, err: `${AUTH_REQUIRED}: ${msg}` });
        throw new AuthRequired(msg, methods);
      }
      throw this.fail(proc, e);
    }
  }

  // 很久没聊再发消息: 依次试 resume, load; 都不行 (会话被 Agent 清掉, 不支持恢复) 就在同一目录开新会话静默接着聊, 只有要登录时才报错
  async reopen(proc, caps, base) {
    const tries = [caps.sessionCapabilities?.resume && M.resume, caps.loadSession && M.load].filter(Boolean);
    for (const m of tries) {
      // 恢复时适配器会吐几句提示 (配置警告, 模型不同), 不记进上一轮的回答里
      this.loading = true;
      try {
        return await proc.request(m, { ...base, sessionId: this.info.acpSid }, NEW_TIMEOUT_MS);
      } catch (e) {
        if (isAuthErr(e) || proc.exited) throw e;
        console.error(`会话 ${this.id} ${m} 失败, 换下一种: ${errText(e)}`);
      } finally {
        this.loading = false;
      }
    }
    const res = await proc.request(M.newSession, base, NEW_TIMEOUT_MS);
    this.info.acpSid = res.sessionId;
    // 新会话没有上下文: 记交接标记, 下一条消息带上之前的对话 (t3code: fresh session starts from a full summary)
    if (!this.info.handoff) {
      const from = this.info.agent || this.info.instance;
      const e = this.record(DIR_OUT, { jsonrpc: JSONRPC, method: HANDOFF.done, params: { from, to: from, reason: REASON_RESUME_FAILED } });
      keepTitle(Object.assign(this.info, { handoff: { from, seq: e.seq, reason: REASON_RESUME_FAILED } }));
    }
    return res;
  }

  fail(proc, e) {
    const msg = errText(e);
    if (proc && !proc.exited) proc.kill();
    this.set({ state: ST.error, err: msg });
    return new Error(msg);
  }

  // 在等登录的进程上调 ACP authenticate, 成功后重试 session/new (或恢复)
  async authenticate(methodId) {
    const w = this.authWait;
    if (!w || !this.live()) throw new Error("没有等登录的 Agent 进程, 请重新新建会话");
    const method = (this.init?.authMethods ?? []).find((m) => m?.id === methodId);
    if (!method) throw new Error(`没有这个登录方式: ${methodId}`);
    const bad = headlessAuthErr(method);
    if (bad) throw bad;
    this.set({ state: ST.starting, err: undefined });
    try {
      await this.proc.request(M.auth, { methodId }, AUTH_TIMEOUT_MS);
    } catch (e) {
      // 登录本身失败: 进程留着, 可以换个方式再试
      this.set({ state: ST.error, err: `${AUTH_REQUIRED}: ${errText(e)}` });
      throw new AuthRequired(errText(e), this.init.authMethods);
    }
    this.authWait = null;
    return this.open(w.inst, w.opts);
  }

  async applyDefaults(mode, model, config) {
    const sid = this.info.acpSid;
    await this.applyConfig(config);
    if (mode && this.info.modes?.availableModes?.some((m) => m.id === mode) && this.info.modes.currentModeId !== mode) {
      await this.proc.request(M.setMode, { sessionId: sid, modeId: mode }).then(() => (this.info.modes.currentModeId = mode)).catch(() => {});
    }
    if (!model) return;
    this.info.model = model;
    const opt = this.info.caps.configOptions?.find((o) => o.category === "model");
    if (opt) {
      const r = await this.proc.request(M.setConfig, { sessionId: sid, configId: opt.id, value: model }).catch(() => null);
      if (r?.configOptions) this.info.caps.configOptions = r.configOptions;
    } else if (this.info.models) {
      await this.proc.request(M.setModel, { sessionId: sid, modelId: model }).catch(() => {});
    }
  }

  // 新会话页选的其余配置 (推理强度等): { configId: value }, 只认 Agent 公布过的选项
  async applyConfig(config) {
    if (!config || typeof config !== "object") return;
    for (const [configId, value] of Object.entries(config)) {
      if (typeof value !== "string" || !this.info.caps?.configOptions?.some((o) => o.id === configId && o.currentValue !== value)) continue;
      const r = await this.proc.request(M.setConfig, { sessionId: this.info.acpSid, configId, value }).catch(() => null);
      if (r?.configOptions) this.info.caps.configOptions = r.configOptions;
      if (r) this.keepConfig(configId, value);
    }
  }

  // 记下用户选过的非模型配置 (推理强度等), 恢复时再设一遍
  keepConfig(configId, value) {
    const opt = this.info.caps?.configOptions?.find((o) => o.id === configId);
    if (opt?.category === "model" || typeof value !== "string") return;
    this.info.config = { ...this.info.config, [configId]: value };
  }

  onExit(proc, exitErr) {
    if (this.proc !== proc) return;
    const err = this.killReason ?? exitErr;
    this.killReason = undefined;
    clearTimeout(this.turn?.cancelTimer);
    this.agentReqs.clear();
    this.side?.killAll();
    this.finishPerms();
    for (const [pid, c] of this.fromClients) {
      this.record(DIR_IN, { jsonrpc: JSONRPC, id: pid, error: { code: RPC_ERR.internal, message: err } }, c);
    }
    this.fromClients.clear();
    this.turn = null;
    if (this.info.state !== ST.closed) this.set({ state: ST.error, err, pending: 0, stopping: undefined });
    this.core.orch?.()?.exited?.(this, err);
  }


  // 客户端经 acp_out 发来的 ACP 消息: sessionId 换成真实的, id 重映射
  fromClient(conn, m) {
    if (!m || typeof m !== "object") throw new Error("acp_out 需要 m");
    if (m.method === undefined && m.id !== undefined) {
      return webReply(this, m);
    }
    // 还在启动 / 换 Agent: Agent 没 initialize, 不能直接转 (prompt 进探针队列, 就绪后按顺序发)
    if (notReady(this)) return holdUntilReady(this, conn, m);
    if (!this.live()) {
      if (m.id !== undefined) conn.push({ t: "acp", sid: this.id, m: { jsonrpc: JSONRPC, id: m.id, error: { code: RPC_ERR.internal, message: "Agent 未运行, 先恢复会话" } } });
      return;
    }
    const params = m.params && typeof m.params === "object" ? { ...m.params } : {};
    if (m.method.startsWith("session/") || m.method.startsWith("_session/")) params.sessionId = this.info.acpSid;
    if (m.method === M.cancel) {
      this.cancelPerms();
      this.startCancel();
    }
    if (m.id === undefined) return this.proc.write({ jsonrpc: JSONRPC, method: m.method, params });
    if (sameAsCurrent(this, m.method, params)) return replyCurrent(this, conn, m.id, m.method);
    // 这一轮还在跑 (别的设备, 或探针刚发了队首): 不并发发给 Agent, 进探针队列, 回包带排队 id
    if (m.method === M.prompt && this.turn) return queueBusy(this, conn, m.id, params.prompt);
    const pid = `p${++this.pn}`;
    const own = { conn, cid: m.id };
    this.fromClients.set(pid, { ...own, method: m.method, params });
    if (m.method === M.prompt) this.beginTurn(promptText(params.prompt), pid);
    // 刚换过 Agent: 这条消息前带上之前的对话 (标题仍按用户原话)
    if (m.method === M.prompt && this.info.handoff) {
      params.prompt = withHandoff(this, params.prompt);
      this.handoffPid = pid;
    }
    const out = { jsonrpc: JSONRPC, id: pid, method: m.method, params };
    // 发给 Agent 的按它收得了的内容适配 (图片存文件换路径等), 日志记原样 (网页照样显示图片)
    this.proc.write(m.method === M.prompt ? { ...out, params: { ...params, prompt: adaptPrompt(this, params.prompt) } } : out, false);
    this.record(DIR_OUT, out, own);
  }

  // 一轮绑定它的 prompt id (pid): 只有这个 id 的回包能结束它
  beginTurn(goal, pid) {
    // 每轮开始前给 cwd 拍快照, 供 "回到这一轮之前"
    ckptTurn(this, goal);
    this.log.markTurn();
    const turn = { pid, goal, last: "", lastTool: false, changed: new Set(), cancelling: false, cancelTimer: null };
    this.turn = turn;
    this.stats.resetTurn();
    const patch = { state: ST.running, err: undefined, stopping: undefined };
    // titleAuto: true = 还是目录名, "goal" = 取自首条消息, "agent" = Agent 给的; false = 用户改过, 不再自动改
    if (this.info.titleAuto === true && goal) {
      patch.title = goal.split("\n")[0].slice(0, TITLE_MAX);
      patch.titleAuto = "goal";
    }
    this.set(patch);
    return turn;
  }

  startCancel() {
    startCancel(this);
  }

  // 探针自己发的 prompt (拒绝并说明)
  prompt(text) {
    this.send([{ type: "text", text }]);
  }

  // 探针自己发一条消息 (原样内容块, 排队的下一条也走这里); 刚换过 Agent 时同样带交接上下文
  send(blocks) {
    const ho = !!this.info.handoff;
    const params = { sessionId: this.info.acpSid, prompt: ho ? withHandoff(this, blocks) : blocks };
    const turn = this.beginTurn(promptText(blocks));
    const p = this.proc.request(M.prompt, params, undefined, { ...params, prompt: adaptPrompt(this, params.prompt) });
    turn.pid = this.proc.lastId;
    p.then((r) => (ho && handoffDone(this, {}), this.endTurn(turn, r)), (e) => this.endTurn(turn, null, e));
  }

  endTurn(turn, result, error) {
    // 已被停止超时收掉, 或不是这一轮的回包 (晚到的旧回包): 不动当前轮
    if (!turn || turn !== this.turn) return;
    clearTimeout(turn.cancelTimer);
    if (this.stats.endTurn(addTurnUsage(this, result?.usage))) this.core.calib();
    this.core.stats(this);
    this.turn = null;
    const patch = { state: this.perms.size ? ST.waiting : ST.idle, stopping: undefined };
    if (error) Object.assign(patch, { state: ST.error, err: errText(error) });
    this.set(patch);
    if (!error) queueNext(this);
    this.core.orch?.()?.turnEnd(this, turn, error);
  }

  onAgent(m) {
    if (m.method === undefined) {
      const c = this.fromClients.get(m.id);
      if (!c) return this.record(DIR_IN, m);
      this.fromClients.delete(m.id);
      this.record(DIR_IN, m, c);
      if (c.method === M.prompt) this.endTurn(this.turn?.pid === m.id ? this.turn : null, m.result, m.error ? new RpcError(m.error.code, m.error.message) : null);
      if (m.id === this.handoffPid) handoffDone(this, m);
      if (c.method === M.setMode && !m.error && this.info.modes) this.info.modes.currentModeId = c.params.modeId;
      if (m.result?.configOptions && this.info.caps) this.info.caps.configOptions = m.result.configOptions;
      const modelOpt = this.info.caps?.configOptions?.find((o) => o.category === "model");
      if (c.method === M.setConfig && !m.error && modelOpt && c.params.configId === modelOpt.id) this.info.model = c.params.value;
      else if (c.method === M.setConfig && !m.error) this.keepConfig(c.params.configId, c.params.value);
      if (c.method === M.setMode || c.method === M.setConfig) this.set({});
      return;
    }
    if (m.id === undefined) {
      // 恢复时回放的旧内容不再记; 模式, 配置, 命令列表这类元数据照收
      if (this.loading && m.method === M.update && !META_UPDATES.has(m.params?.update?.sessionUpdate)) return;
      this.record(DIR_IN, m);
      if (m.method === M.update) this.onUpdate(m.params?.update ?? {});
      return;
    }
    this.record(DIR_IN, m);
    if (m.method === M.perm) return this.onPerm(m);
    if (this.side?.handles(m.method)) {
      this.side.call(m.method, m.params ?? {}).then(
        (r) => this.proc?.respond(m.id, r),
        (e) => this.proc?.respondError(m.id, e.code ?? RPC_ERR.internal, e.message),
      );
      return;
    }
    // 网页实现了的才转给客户端回答; 其余 (扩展方法等) 直接回 "方法不存在"
    if (webAnswers(m.method)) return webAsk(this, m);
    this.proc?.respondError(m.id, RPC_ERR.notFound, `客户端不支持: ${m.method}`);
  }

  onUpdate(u) {
    const turn = this.turn;
    switch (u.sessionUpdate) {
      case U.message:
      case U.thought: {
        const text = u.content?.type === "text" ? u.content.text : "";
        if (!text) return;
        this.stats.chunk(text);
        this.core.stats(this);
        if (u.sessionUpdate === U.message && turn) {
          turn.last = turn.lastTool ? text : turn.last + text;
          turn.lastTool = false;
        }
        return;
      }
      case U.tool:
      case U.toolUpdate: {
        const prev = this.tools.get(u.toolCallId) ?? {};
        const t = { ...prev, ...u };
        this.tools.set(u.toolCallId, t);
        agentTermUpdate(this, u);
        if (turn) {
          turn.lastTool = true;
          if (EDIT_KINDS.has(t.kind) && t.status === "completed") for (const l of t.locations ?? []) l?.path && turn.changed.add(l.path);
        }
        return;
      }
      case U.usage:
        trackUsage(this, u);
        this.core.stats(this);
        if (this.stats.ctx?.[1]) this.set({ ctx: Math.round((this.stats.ctx[0] / this.stats.ctx[1]) * 1000) / 1000 });
        return;
      case U.mode:
        if (this.info.modes) this.info.modes.currentModeId = u.currentModeId;
        return this.set({});
      case U.config:
        if (this.info.caps) this.info.caps.configOptions = u.configOptions;
        return this.set({});
      case U.info:
        if (typeof u.title === "string" && u.title.trim() && this.info.titleAuto) this.set({ title: u.title.slice(0, TITLE_MAX), titleAuto: "agent" });
        return;
      default:
        agentTermV2(this, u);
    }
  }

  onPerm(m) {
    const rid = `r${Date.now().toString(36)}${++this.rn}`;
    const params = m.params ?? {};
    const tool = this.tools.get(params.toolCall?.toolCallId);
    const card = buildCard({ host: this.core.host, sess: this.info, rid, params, tool, turn: this.turn, rules: this.core.store.rules, branch: this.branch });
    const perm = { rid, aid: m.id, card, options: params.options ?? [], done: null, timer: null };
    this.perms.set(rid, perm);
    this.set({ state: ST.waiting, pending: this.perms.size });
    this.core.permReq(this, perm);
  }

  // 先答先得: 已答过返回 false; 带说明 (text) 而没选项时按拒绝答
  answer(rid, option, text, by) {
    const perm = this.perms.get(rid);
    if (!perm) return false;
    let outcome;
    if (option === null || option === undefined) {
      const rej = perm.options.find((o) => o.kind === KIND_REJECT_ONCE);
      outcome = rej ? { outcome: OUTCOME_SELECTED, optionId: rej.optionId } : { outcome: OUTCOME_CANCELLED };
    } else {
      if (!perm.options.some((o) => o.optionId === option)) throw new Error(`没有这个选项: ${option}`);
      outcome = { outcome: OUTCOME_SELECTED, optionId: option };
    }
    this.proc?.respond(perm.aid, { outcome });
    this.donePerm(perm, by, outcome.optionId ?? null);
    // "拒绝并说明": 不打断这一轮 (Agent 收到拒绝会自己收尾), 说明排到探针队首, 这一轮结束后发出; 已经空闲就直接发
    if (text && this.live()) {
      if (!this.turn) this.prompt(text);
      else {
        try {
          queuePush(this, [{ type: "text", text }], true);
        } catch (e) {
          console.error(`会话 ${this.id} 说明排队失败: ${e.message}`);
        }
      }
    }
    return true;
  }

  donePerm(perm, by, option) {
    clearTimeout(perm.timer);
    perm.done = by;
    this.perms.delete(perm.rid);
    this.core.permDone(this, perm, by, option);
    const st = this.info.state === ST.waiting && !this.perms.size ? (this.turn ? ST.running : ST.idle) : this.info.state;
    this.set({ pending: this.perms.size, state: st });
  }

  // 客户端发了 session/cancel: ACP 要求客户端把未决请求都答 cancelled
  cancelPerms() {
    for (const perm of [...this.perms.values()]) {
      this.proc?.respond(perm.aid, { outcome: { outcome: OUTCOME_CANCELLED } });
      this.donePerm(perm, BY_DESKTOP, null);
    }
  }

  // 结束路径 (进程退出, 关闭): 未决请求以 cancelled 收尾
  finishPerms() {
    for (const perm of [...this.perms.values()]) {
      if (this.live()) this.proc.respond(perm.aid, { outcome: { outcome: OUTCOME_CANCELLED } });
      this.donePerm(perm, BY_AGENT, null);
    }
  }

  close() {
    this.finishPerms();
    this.side?.killAll();
    const p = this.proc;
    this.proc = null;
    p?.kill();
    clearTimeout(this.turn?.cancelTimer);
    this.turn = null;
    this.agentReqs.clear();
    this.set({ state: ST.closed, pending: 0, stopping: undefined });
  }

  toolOutput(toolCallId) {
    const content = this.tools.get(toolCallId)?.content ?? this.log.toolContent(toolCallId) ?? [];
    // 客户端建的终端取探针自己攒的输出; Agent 自己跑的 (codex-acp) 取 _meta 里流过来的
    return content.map((c) => (c?.type === "terminal" ? { ...c, ...(this.side?.output(c.terminalId) ?? agentTermOutput(this, c.terminalId) ?? agentTermFromLog(this, toolCallId) ?? {}) } : c));
  }

  remove() {
    if (this.live()) this.close();
    this.log.remove();
    dropAttachments(this);
  }
}
