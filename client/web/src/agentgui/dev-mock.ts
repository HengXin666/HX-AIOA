import type { Sock } from "./conn";
import { STORAGE_AG_MOCK } from "./constants";
import { setFactory } from "./conns";
import { mockShell, mockTermFrame, mockWorktree } from "./dev-mock-shell";
import { mockPr } from "./dev-mock-pr";
import { mockIssue } from "./dev-mock-issue";
import { mockWorkflow } from "./dev-mock-workflow";
import { mockFiles, mockRead, mockSearch } from "./dev-mock-search";
import { agHub } from "./hub";
import { putPair } from "./pairs";
import type { Card, Instance, JsonRpc, LogItem, QueueItem, SessionInfo, Settings } from "./types";
import { mockChanges, mockPrInfo, mockPrMade } from "./dev-mock-diff";
import { claudeLimitMeta, elicitScene, mockQuotas, mockUsage, quotaScene } from "./dev-mock-usage";
import { mockSeen, mockSwitch, planCard, planTool, wantsPlan } from "./dev-mock-approve";
import { timelineScenes } from "./dev-mock-timeline";
import { mockOrchList, orchScenes } from "./dev-mock-orch";

// 只在 dev 下用: 内存里的模拟探针, 走与真实直连相同的帧, 用来看归约与渲染
export const MOCK_HOST = "mock-pc";
const CWD = "~/code/HX-AIOA";
const T0 = Date.now() - 600_000;
// 停止后模拟 Agent 收尾的时长: 这段时间 info.stopping = true (界面显示 "正在停止")
const STOP_MS = 1200;

const upd = (sid: string, update: Record<string, unknown>): JsonRpc => ({ jsonrpc: "2.0", method: "session/update", params: { sessionId: sid, update } });
const text = (t: string) => ({ type: "text", text: t });

function history(sid: string): JsonRpc[] {
  return [
    { jsonrpc: "2.0", id: 1, method: "session/prompt", params: { sessionId: sid, prompt: [text("安卓头像上传加实时进度, 切后台也继续传")] } },
    upd(sid, { sessionUpdate: "agent_thought_chunk", content: text("先看现有的上传实现, 找到请求体在哪里构造。") }),
    upd(sid, { sessionUpdate: "tool_call", toolCallId: "c1", title: "读取 AvatarUploads.kt", kind: "read", status: "completed", locations: [{ path: "client/android/AvatarUploads.kt" }], rawInput: { path: "client/android/AvatarUploads.kt" } }),
    upd(sid, { sessionUpdate: "tool_call", toolCallId: "c2", title: "读取 AvatarUploads.kt", kind: "read", status: "completed", locations: [{ path: "client/android/AvatarUploads.kt", line: 120 }] }),
    upd(sid, { sessionUpdate: "tool_call", toolCallId: "c3", title: "搜索 asRequestBody", kind: "search", status: "completed", rawInput: { pattern: "asRequestBody" } }),
    upd(sid, {
      sessionUpdate: "plan",
      entries: [
        { content: "计数请求体 CountingBody", status: "completed", priority: "high" },
        { content: "前台服务 TransferService", status: "in_progress", priority: "high" },
        { content: "单测与真机验证", status: "pending", priority: "medium" },
      ],
    }),
    upd(sid, {
      sessionUpdate: "tool_call",
      toolCallId: "c4",
      title: "编辑 Net.kt",
      kind: "edit",
      status: "completed",
      locations: [{ path: "client/android/Net.kt" }],
      content: [{ type: "diff", path: "client/android/Net.kt", oldText: "val body = file.asRequestBody(type)\nclient.newCall(req).execute()\nreturn ok", newText: "val body = file.asRequestBody(type)\nval counted = CountingBody(body) { onProgress(it) }\nclient.newCall(req.withBody(counted)).execute()\nreturn ok" }],
    }),
    upd(sid, { sessionUpdate: "agent_message_chunk", content: text("计数请求体已经接上, 进度每 2% 回调一次, ") }),
    upd(sid, { sessionUpdate: "agent_message_chunk", content: text("和文件传输一致。现在跑单测确认没有回归。") }),
    { jsonrpc: "2.0", id: 1, result: { stopReason: "end_turn", usage: { inputTokens: 41200, outputTokens: 3100, cachedReadTokens: 33800, cachedWriteTokens: 2000 } } },
    upd(sid, { sessionUpdate: "available_commands_update", availableCommands: [{ name: "compact", description: "压缩上下文" }, { name: "review", description: "审查当前改动" }, { name: "init", description: "生成 AGENTS.md" }] }),
    upd(sid, { sessionUpdate: "usage_update", used: 53120, size: 200000, cost: { amount: 0.04, currency: "USD" }, _meta: claudeLimitMeta("seven_day", 0.27, "allowed", 90) }),
    upd(sid, { sessionUpdate: "usage_update", used: 53120, size: 200000, cost: { amount: 0.04, currency: "USD" }, _meta: claudeLimitMeta("five_hour", 0.86, "allowed_warning") }),
  ];
}

const MODES = { currentModeId: "default", availableModes: [{ id: "default", name: "需审批" }, { id: "acceptEdits", name: "自动改文件" }, { id: "plan", name: "只做计划" }] };
const CONFIG = [
  { id: "model", name: "模型", category: "model", type: "select", currentValue: "sonnet", options: [{ value: "sonnet", name: "Sonnet" }, { value: "opus", name: "Opus" }, { value: "haiku", name: "Haiku" }] },
  { id: "effort", name: "思考深度", category: "thought_level", type: "select", currentValue: "medium", options: [{ value: "low", name: "低" }, { value: "medium", name: "中" }, { value: "high", name: "高" }] },
];

const CODEX_MODES = { currentModeId: "read-only", availableModes: [{ id: "read-only", name: "Read-only" }, { id: "workspace-write", name: "Workspace access" }, { id: "agent-full-access", name: "Full access" }] };
const CODEX_CONFIG = [
  { id: "model", name: "Model", category: "model", type: "select", currentValue: "gpt-5.5", options: [{ value: "gpt-5.5", name: "GPT-5.5" }, { value: "gpt-5.5-codex", name: "GPT-5.5 Codex" }, { value: "o5-mini", name: "o5 mini" }] },
  { id: "reasoning_effort", name: "Reasoning", category: "thought_level", type: "select", currentValue: "high", options: [{ value: "low", name: "Low" }, { value: "medium", name: "Medium" }, { value: "high", name: "High" }, { value: "xhigh", name: "Xhigh" }] },
];

class MockProbe implements Sock {
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  private seq: Record<string, number> = {};
  private logs: Record<string, LogItem[]> = {};
  private sessions: SessionInfo[] = [];
  private instances: Instance[] = [
    { id: "claude", name: "Claude Code (订阅)", kind: "claude", cmd: "npx", args: ["-y", "@agentclientprotocol/claude-agent-acp"], model: "sonnet" },
    { id: "codex", name: "Codex", kind: "codex", cmd: "npx", args: ["-y", "@agentclientprotocol/codex-acp"] },
    // 认不出品牌的自定义 ACP 命令: 用通用图标
    { id: "my-acp", name: "自建 ACP", kind: "custom", cmd: "my-acp-agent", args: ["--stdio"] },
  ];
  private settings: Settings = { watchPush: "quiet", quietRepushSec: 60 };
  private wait: (() => void) | null = null;
  // 排队消息 (#193): 和真探针一样存在 "探针" 这边, 这一轮结束发下一条
  private queues: Record<string, QueueItem[]> = {};
  private qn = 0;
  // 未决审批 (附着时整份下发 perms 帧, 同真探针); 每会话一轮的代号, 停止后旧脚本不再出帧
  private cards: Record<string, Card[]> = {};
  private gen: Record<string, number> = {};

  constructor() {
    this.addSession("s1", "修头像上传进度", "idle", history("s1"));
    this.addSession("s2", "Agent GUI 原型", "idle", [{ jsonrpc: "2.0", id: 1, method: "session/prompt", params: { sessionId: "s2", prompt: [text("画一张桌面原型")] } }, upd("s2", { sessionUpdate: "agent_message_chunk", content: text("原型已放在 docs/design/agent-gui/3-desktop.svg。") }), { jsonrpc: "2.0", id: 1, result: { stopReason: "end_turn" } }]);
    // 左栏文件夹树要看多个项目
    this.addSession("s3", "树组件加拖放", "idle", [], "~/code/HX-UI");
    this.addSession("s4", "探针终端 PTY", "running", []);
    this.addSession("s5", "整理周报", "idle", [], "~/notes");
    for (const t of timelineScenes()) this.addSession(t.id, t.title, "idle", t.log);
    const q = quotaScene();
    this.addSession(q.id, q.title, q.state, q.log);
    Object.assign(this.sessions[this.sessions.length - 1]!, q.extra);
    const e = elicitScene();
    this.addSession(e.id, e.title, e.state, e.log);
    // 跨 CLI 编排 (#192): Codex 主会话 + 三个子会话, 其中一个等审批
    for (const o of orchScenes()) {
      this.addSession(o.id, o.title, o.state, o.log);
      Object.assign(this.sessions[this.sessions.length - 1]!, o.extra);
      const card = o.card?.(MOCK_HOST, CWD);
      if (card) (this.cards[o.id] = [card]), agHub.mockCard(card);
    }
    setTimeout(() => {
      this.readyState = 1;
      this.onopen?.();
      this.emit({ t: "challenge", nonce: "n1", host: MOCK_HOST, pub: {} });
    }, 30);
  }

  private addSession(id: string, title: string, state: SessionInfo["state"], log: JsonRpc[], cwd = CWD): void {
    this.sessions.push({ id, instance: "claude", agent: "Claude Code", title, cwd, state, created: T0, updated: Date.now(), pending: 0, adds: 59, dels: 7, branch: "oa_3", modes: MODES, configOptions: CONFIG, ctx: 0.26, caps: { steering: true } });
    this.logs[id] = [];
    this.seq[id] = 0;
    for (const m of log) this.log(id, m, T0 + this.seq[id]! * 4000);
  }

  private log(sid: string, m: JsonRpc, at = Date.now()): LogItem {
    const it = { seq: ++this.seq[sid]!, m, at };
    this.logs[sid]!.push(it);
    return it;
  }

  // 和真探针一样按批下发: 同一时刻发的帧合成一条消息 (网页同一批处理, 排队与轮结束不会被拆开看到)
  private outbox: unknown[] = [];
  private emit(f: unknown): void {
    this.outbox.push(f);
    if (this.outbox.length > 1) return;
    setTimeout(() => {
      const q = this.outbox;
      this.outbox = [];
      this.onmessage?.({ data: JSON.stringify(q.length === 1 ? q[0] : q) });
    }, 5);
  }

  private out(sid: string, m: JsonRpc): void {
    const it = this.log(sid, m);
    this.emit({ t: "acp", sid, seq: it.seq, m, at: it.at });
  }

  close(): void {
    this.readyState = 3;
  }

  send(s: string): void {
    const f = JSON.parse(s) as Record<string, unknown>;
    const sid = String(f.sid ?? "");
    switch (f.t) {
      case "hello":
        return this.emit({ t: "ready", device: f.device, host: MOCK_HOST, sessions: this.sessions, instances: this.instances, settings: this.settings, caps: { git: true, term: true, termAttach: true, worktree: true, scripts: true, pr: true, issue: true, workflow: true, workflowEdit: true, load: true, preview: true } });
      case "attach": {
        const all = this.logs[sid] ?? [];
        const since = typeof f.since === "number" ? f.since : 0;
        const items = all.filter((x) => x.seq > since);
        this.emit({ t: "window", sid, from: items[0]?.seq ?? since, to: this.seq[sid] ?? 0, more: false, items });
        this.emit({ t: "perms", sid, cards: this.cards[sid] ?? [] });
        return this.emit({ t: "queue", sid, items: this.queues[sid] ?? [] });
      }
      case "acp_out":
        return this.acp(sid, f.m as JsonRpc);
      case "perm":
        this.cards[sid] = (this.cards[sid] ?? []).filter((c) => c.rid !== f.rid);
        this.emit({ t: "perm_done", sid, rid: f.rid, by: "desktop", option: f.option });
        // 拒绝并说明: 同真探针, 不打断这一轮, 说明排到队首
        if (typeof f.text === "string" && f.text) {
          this.queues[sid] = [{ id: `q${++this.qn}`, blocks: [text(f.text)], at: Date.now() }, ...(this.queues[sid] ?? [])];
          this.emit({ t: "queue", sid, items: this.queues[sid] });
        }
        this.setState(sid, "running", 0);
        this.wait?.();
        this.wait = null;
        return;
      case "hx":
        return this.hx(Number(f.id), String(f.m), (f.p ?? {}) as Record<string, unknown>);
      case "term_frame":
        return mockTermFrame(f.f as Record<string, unknown>, (x) => this.emit(x));
    }
  }

  private setState(sid: string, state: SessionInfo["state"], pending: number, stopping?: boolean): void {
    const s = this.sessions.find((x) => x.id === sid);
    if (!s) return;
    Object.assign(s, { state, pending, stopping, updated: Date.now() });
    this.emit({ t: "session", info: { ...s } });
  }

  private acp(sid: string, m: JsonRpc): void {
    // 对 Agent 请求的回包 (提问表单): 同真探针记进日志, 演示里 Agent 收到后结束这一轮
    if (m.method === undefined && m.id !== undefined) {
      this.out(sid, m);
      this.out(sid, upd(sid, { sessionUpdate: "agent_message_chunk", content: text("收到, 按你的选择发。") }));
      this.out(sid, { jsonrpc: "2.0", id: 1, result: { stopReason: "end_turn" } });
      return this.setState(sid, "idle", 0);
    }
    if (m.method === "session/set_mode") {
      this.out(sid, upd(sid, { sessionUpdate: "current_mode_update", currentModeId: m.params?.modeId }));
      return this.emit({ t: "acp", sid, seq: this.seq[sid], m: { jsonrpc: "2.0", id: m.id, result: {} } });
    }
    // 停止: 未决审批答 cancelled, stopping 一会儿再回 cancelled (同真探针等 Agent 收尾)
    if (m.method === "session/cancel") {
      this.wait = null;
      this.gen[sid] = (this.gen[sid] ?? 0) + 1;
      for (const c of this.cards[sid] ?? []) {
        this.emit({ t: "perm_done", sid, rid: c.rid, by: "desktop", option: null });
        agHub.dropCard(MOCK_HOST, sid, c.rid);
      }
      this.cards[sid] = [];
      this.setState(sid, "running", 0, true);
      setTimeout(() => this.finish(sid, "cancelled"), STOP_MS);
      return;
    }
    // 插话 (ACP 扩展): 记进日志并回 injected, 时间线出 "插话: ..."
    if (m.method === "_session/steering") {
      this.out(sid, m);
      return this.emit({ t: "acp", sid, seq: this.seq[sid], m: { jsonrpc: "2.0", id: m.id, result: { outcome: "injected" } } });
    }
    if (m.method !== "session/prompt") return this.emit({ t: "acp", sid, seq: this.seq[sid], m: { jsonrpc: "2.0", id: m.id, result: {} } });
    this.pid = m.id;
    this.out(sid, m);
    this.setState(sid, "running", 0);
    void this.script(sid, wantsPlan(m.params?.prompt));
  }

  private pid: JsonRpc["id"];

  private async script(sid: string, plan = false): Promise<void> {
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    // 停止之后旧脚本不再出帧 (这一轮已按 cancelled 结束)
    const g = this.gen[sid] ?? 0;
    const live = () => (this.gen[sid] ?? 0) === g;
    const say = (m: JsonRpc) => live() && this.out(sid, m);
    for (const w of ["想一下要跑哪些", "测试, 先只跑单测。"]) {
      say(upd(sid, { sessionUpdate: "agent_thought_chunk", content: text(w) }));
      await sleep(300);
    }
    say(upd(sid, plan ? planTool(`x${this.seq[sid]}`) : { sessionUpdate: "tool_call", toolCallId: `x${this.seq[sid]}`, title: "./gradlew :app:testDebugUnitTest", kind: "execute", status: "pending", rawInput: { command: "./gradlew :app:testDebugUnitTest", cwd: "client/android" } }));
    const tcid = `x${this.seq[sid]! - 1}`;
    const cmd: Card = {
      rid: `r${this.seq[sid]}`,
      sid,
      host: MOCK_HOST,
      agent: "Claude Code",
      title: "修头像上传进度",
      cwd: CWD,
      branch: "oa_3",
      at: Date.now(),
      tool: { kind: "execute", title: "要运行命令", content: "./gradlew :app:testDebugUnitTest", locations: ["client/android"] },
      goal: "安卓头像上传加实时进度, 切后台也继续传",
      last: "计数请求体已经接上, 进度每 2% 回调一次, 和文件传输一致。现在跑单测确认没有回归。",
      risk: "low",
      why: ["只写工作区", "不联网"],
      changed: 3,
      options: [
        { optionId: "allow", kind: "allow_once", name: "允许" },
        { optionId: "always", kind: "allow_always", name: "总是允许" },
        { optionId: "reject", kind: "reject_once", name: "拒绝" },
      ],
    };
    const card = plan ? planCard(cmd) : cmd;
    if (!live()) return;
    this.setState(sid, "waiting", 1);
    this.cards[sid] = [...(this.cards[sid] ?? []), card];
    this.emit({ t: "perm_req", sid, rid: card.rid, card });
    agHub.mockCard(card);
    await new Promise<void>((r) => (this.wait = r));
    agHub.dropCard(MOCK_HOST, sid, card.rid);
    say(upd(sid, { sessionUpdate: "tool_call_update", toolCallId: tcid, status: "in_progress" }));
    for (let i = 0; i < 6; i++) {
      this.emit({ t: "stats", sid, ctx: [54000 + i * 300, 200000], tps: 55 + i, est: true, hit: 0.82, cost: 0.045 });
      await sleep(250);
    }
    say(upd(sid, { sessionUpdate: "tool_call_update", toolCallId: tcid, status: "completed", content: [{ type: "content", content: text("BUILD SUCCESSFUL in 41s") }] }));
    for (const w of ["单测全部通过 (", "AvatarUploadsTest, CountingBodyTest)。", "\n\n要我继续做前台服务吗?"]) {
      say(upd(sid, { sessionUpdate: "agent_message_chunk", content: text(w) }));
      await sleep(200);
    }
    if (live()) this.finish(sid, "end_turn");
  }

  private finish(sid: string, stop: string): void {
    this.out(sid, { jsonrpc: "2.0", id: this.pid, result: { stopReason: stop } });
    this.cards[sid] = [];
    this.setState(sid, "idle", 0);
    const next = this.queues[sid]?.shift();
    if (!next) return;
    this.emit({ t: "queue", sid, items: this.queues[sid] });
    this.acp(sid, { jsonrpc: "2.0", id: `h${++this.qn}`, method: "session/prompt", params: { sessionId: sid, prompt: next.blocks } });
  }

  // queue/*: 与探针同语义 (空闲时 add 直接发)
  private queue(m: string, p: Record<string, unknown>): unknown {
    const sid = String(p.sid);
    const q = (this.queues[sid] ??= []);
    const at = q.findIndex((x) => x.id === p.id);
    if (m === "queue/add") {
      const blocks = p.blocks as QueueItem["blocks"];
      if (this.sessions.find((x) => x.id === sid)?.state === "idle" && !q.length) {
        this.acp(sid, { jsonrpc: "2.0", id: `h${++this.qn}`, method: "session/prompt", params: { sessionId: sid, prompt: blocks } });
        return { items: q, sent: true };
      }
      q.push({ id: `q${++this.qn}`, blocks, at: Date.now() });
    } else if (m === "queue/update" && at >= 0) q[at] = { ...q[at]!, blocks: p.blocks as QueueItem["blocks"] };
    else if (m === "queue/remove" && at >= 0) q.splice(at, 1);
    else if (m === "queue/move" && at >= 0) q.splice(Number(p.index) || 0, 0, ...q.splice(at, 1));
    else if (m !== "queue/list") return undefined;
    this.queues[sid] = [...q];
    this.emit({ t: "queue", sid, items: this.queues[sid] });
    return { items: this.queues[sid] };
  }

  // 每轮快照: 每条用户消息都有; 回退会改的文件是固定的三项, 回退后记一行 (同探针)
  private ckpt(m: string, sid: string, seq?: number): unknown {
    const items = (this.logs[sid] ?? []).filter((x) => x.m.method === "session/prompt").map((x) => ({ seq: x.seq, sha: `c${x.seq}`, at: x.at, goal: "" }));
    const files = [{ path: "client/android/Net.kt", status: "M", add: 2, del: 18 }, { path: "client/android/CountingBody.kt", status: "D", add: 0, del: 64 }, { path: "client/android/old.png", status: "A", add: 0, del: 0, bin: true }];
    if (m === "ckpt/list") return { git: true, items, ...(seq === undefined ? {} : { files }) };
    if (this.sessions.find((x) => x.id === sid)?.state === "running") throw new Error("这一轮还在进行, 先停下再回退");
    this.out(sid, { jsonrpc: "2.0", method: "_hx/ckpt_revert", params: { seq, goal: "安卓头像上传加实时进度, 切后台也继续传", files: files.length } });
    return { seq, files };
  }

  private hx(id: number, m: string, p: Record<string, unknown>): void {
    const ok = (r: unknown) => this.emit({ t: "hx_res", id, ok: true, r });
    mockSeen(m, p);
    switch (m) {
      // 会话中途换 Agent: 换成目标 Agent 的模式与配置, 带上请求里的模型 / 模式 / 配置
      case "session/switch": {
        const s = this.sessions.find((x) => x.id === p.sid);
        if (s) mockSwitch(s, p, p.instance === "codex" ? { agent: "Codex", modes: CODEX_MODES, config: CODEX_CONFIG } : { agent: "Claude Code", modes: MODES, config: CONFIG });
        if (s) this.emit({ t: "session", info: { ...s } });
        return ok(s ?? {});
      }
      case "session/create": {
        const sid = `s${this.sessions.length + 1}`;
        this.addSession(sid, String(p.title ?? "新会话"), "idle", []);
        const info = this.sessions.find((s) => s.id === sid);
        if (info && p.worktree) Object.assign(info, mockWorktree(sid, p.worktree as Record<string, unknown>));
        this.emit({ t: "session", info });
        return ok(info);
      }
      case "session/rename": {
        const s = this.sessions.find((x) => x.id === p.sid);
        if (s) s.title = String(p.title);
        return ok(s);
      }
      case "session/delete": {
        const s = this.sessions.find((x) => x.id === p.sid);
        // 模拟 worktree 里有没提交的改动: 不勾 连同改动 就报错
        const w = p.worktree as { force?: boolean } | undefined;
        if (s?.worktree && w && !w.force) return this.emit({ t: "hx_res", id, ok: false, err: "worktree 里还有没提交的改动" });
        this.sessions = this.sessions.filter((x) => x.id !== p.sid);
        return ok({});
      }
      case "session/close":
        this.sessions = this.sessions.filter((x) => x.id !== p.sid);
        return ok({});
      case "log/page":
        this.emit({ t: "window", sid: p.sid, from: 1, to: 1, more: false, items: [] });
        return ok({});
      case "git/status":
        return ok({ branch: "oa_3", upstream: "origin/oa_3", ahead: 1, behind: 0, files: [{ path: "client/android/Net.kt", x: " ", y: "M", add: 18, del: 2 }, { path: "client/android/TransferService.kt", x: " ", y: "M", add: 41, del: 5 }, { path: "client/android/CountingBody.kt", x: "?", y: "?", add: 64, del: 0 }] });
      case "git/diff":
        return ok({ diff: `diff --git a/${String(p.path ?? "client/android/Net.kt")} b/${String(p.path ?? "client/android/Net.kt")}\n--- a\n+++ b\n@@ -10,3 +10,4 @@\n val body = file.asRequestBody(type)\n-client.newCall(req).execute()\n+val counted = CountingBody(body) { onProgress(it) }\n+client.newCall(req.withBody(counted)).execute()\n return ok\n` });
      case "git/changes":
        return ok(mockChanges(p));
      case "git/prinfo":
        return ok(mockPrInfo());
      case "git/pr":
        return ok(mockPrMade());
      case "fs/tree":
        return ok({ entries: p.path ? [{ name: "Net.kt", dir: false, size: 2048 }, { name: "TransferService.kt", dir: false, size: 4096 }] : [{ name: "client", dir: true, size: 0 }, { name: "docs", dir: true, size: 0 }, { name: "README.md", dir: false, size: 2300 }] });
      case "fs/files":
        return ok(mockFiles());
      case "usage/summary":
        return ok(mockUsage(p));
      case "usage/quotas":
        return ok({ source: "magpie", quotas: mockQuotas() });
      case "fs/search":
        try {
          return ok(mockSearch(p));
        } catch (e) {
          return this.emit({ t: "hx_res", id, ok: false, err: (e as Error).message });
        }
      case "fs/read":
        return ok(mockRead(p.path) ?? { text: "# HX-AIOA\n\n个人用的随处可用对话入口。\n", truncated: false });
      case "tool/output":
        return ok({ content: "> Task :app:compileDebugKotlin\n> Task :app:testDebugUnitTest\nAvatarUploadsTest > progress PASSED\nCountingBodyTest > counts PASSED\nBUILD SUCCESSFUL in 41s" });
      case "agent/options": {
        // 模型与权限选项: Codex 公布英文权限名 (界面要译成中文); 自建 ACP 模拟 "起不来" (如服务环境 PATH 缺 bun)
        if (p.instance === "my-acp") return this.emit({ t: "hx_res", id, ok: false, err: "启动失败: env: 'bun': No such file or directory" });
        if (p.instance === "codex") return ok({ configOptions: CODEX_CONFIG, modes: CODEX_MODES });
        return ok({ configOptions: CONFIG, modes: MODES });
      }
      case "dirs/recent":
        return ok({ dirs: [CWD, "~/code/hxoa"] });
      case "instances/list":
        return ok(this.instances);
      case "instances/save":
        this.instances = [...this.instances.filter((x) => x.id !== p.id), p as unknown as Instance];
        return ok(this.instances);
      case "instances/delete":
        this.instances = this.instances.filter((x) => x.id !== p.id);
        return ok(this.instances);
      case "settings/get":
        return ok(this.settings);
      case "settings/set":
        this.settings = { ...this.settings, ...p };
        return ok(this.settings);
      case "devices/list":
        return ok([{ id: "0123456789abcdef", name: "Chrome · Linux (Web)", pub: {}, added: T0, last: Date.now() }]);
      case "devices/remove":
        return ok([]);
      // 跨 CLI 编排 (#192): 这个会话派出的子会话
      case "orch/list":
        return ok(mockOrchList(this.sessions, String(p.sid)));
      case "ckpt/list":
      case "ckpt/revert":
        try {
          return ok(this.ckpt(m, String(p.sid), p.seq === undefined ? undefined : Number(p.seq)));
        } catch (e) {
          return this.emit({ t: "hx_res", id, ok: false, err: (e as Error).message });
        }
      default: {
        if (m.startsWith("queue/")) return ok(this.queue(m, p));
        try {
          const r = m.startsWith("pr/") ? mockPr(m, p) : m.startsWith("issue/") ? mockIssue(m, p) : m.startsWith("workflow/") ? mockWorkflow(m, p, (f) => this.emit(f)) : mockShell(m, p, (f) => this.emit(f));
          if (r !== undefined) return ok(r);
        } catch (e) {
          return this.emit({ t: "hx_res", id, ok: false, err: (e as Error).message });
        }
        this.emit({ t: "hx_res", id, ok: false, err: `模拟探针不支持 ${m}` });
      }
    }
  }
}

export function installMock(): void {
  putPair({ host: MOCK_HOST, pub: {}, routes: [{ kind: "local", url: "http://mock.invalid" }], at: T0 });
  setFactory(MOCK_HOST, () => new MockProbe());
}

export const mockWanted = (): boolean => localStorage.getItem(STORAGE_AG_MOCK) === "1" || location.search.includes("agmock");
