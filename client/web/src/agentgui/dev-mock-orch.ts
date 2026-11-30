import type { AgOrchList, AgOrchStatus } from "@hx-aioa/protocol";
import { HANDOFF } from "./constants";
import type { Card, JsonRpc, SessionInfo } from "./types";

// 模拟探针的跨 CLI 编排场景 (#192): Codex 主会话派了三个子 Agent (完成 / 等审批 / 出错), 一条回流消息
// 只在 dev 下用 (?agmock), 与 dev-mock.ts 同一套帧
export type OrchScene = { id: string; title: string; state: SessionInfo["state"]; log: JsonRpc[]; extra: Partial<SessionInfo>; card?: (host: string, cwd: string) => Card };

const PARENT = "o1";
const KID_DONE = "o2";
const KID_WAIT = "o3";
const KID_ERR = "o4";
const CODEX = "Codex";
const CLAUDE = "Claude Code";
const RPC = "2.0";
const TOOL_ORCH = "hx-orch.";
const T0 = Date.now() - 300_000;
const text = (t: string) => ({ type: "text", text: t });
const upd = (sid: string, update: Record<string, unknown>): JsonRpc => ({ jsonrpc: RPC, method: "session/update", params: { sessionId: sid, update } });
const prompt = (sid: string, id: number, blocks: unknown[]): JsonRpc => ({ jsonrpc: RPC, id, method: "session/prompt", params: { sessionId: sid, prompt: blocks } });
const end = (id: number): JsonRpc => ({ jsonrpc: RPC, id, result: { stopReason: "end_turn" } });
const say = (sid: string, t: string) => upd(sid, { sessionUpdate: "agent_message_chunk", content: text(t) });

const TASKS: Record<string, { agent: string; title: string; task: string }> = {
  [KID_DONE]: { agent: "claude", title: "补上传单测", task: "给 client/android 的 CountingBody 与 AvatarUploads 补单测: 进度回调每 2% 一次, 取消后不再回调。只改 src/test 下的文件, 跑 ./gradlew :app:testDebugUnitTest 全部通过算完成。" },
  [KID_WAIT]: { agent: "claude", title: "审查 Net.kt 改动", task: "审查 client/android/Net.kt 本轮改动 (git diff), 找出可能的回归与线程问题, 只读不改, 列出问题与建议。" },
  [KID_ERR]: { agent: "codex", title: "修文档里的死链", task: "检查 docs/ 下所有 markdown 的相对链接, 修掉指向已删除文件的链接。" },
};
const RESULT = "新增 CountingBodyTest 与 AvatarUploadsTest 共 6 个用例, 全部通过。\n\n- client/android/src/test/CountingBodyTest.kt (新增)\n- client/android/src/test/AvatarUploadsTest.kt (+2 个用例)";
const ERR = "模型商返回 429: 额度不足, 请稍后再试";

function spawnCall(sid: string, kid: string, n: number): JsonRpc {
  const t = TASKS[kid]!;
  const out = { id: kid, agent: t.agent === "codex" ? CODEX : CLAUDE, title: t.title, status: "running", next: "完成后会以消息回到你这里; 现在需要结果就调 wait_agent" };
  return upd(sid, { sessionUpdate: "tool_call", toolCallId: `sp${n}`, title: `${TOOL_ORCH}spawn_agent`, kind: "other", status: "completed", rawInput: t, content: [{ type: "content", content: text(JSON.stringify(out, null, 1)) }] });
}

function parentLog(): JsonRpc[] {
  const sid = PARENT;
  const wake = `[HX-AIOA 子 Agent 完成] 你派出的子 Agent 交回了结果, 据此继续 (需要时用 send_agent 追问):\n\n- ${CLAUDE} 子会话 ${KID_DONE} (${TASKS[KID_DONE]!.title}) [done]\n${RESULT}`;
  return [
    prompt(sid, 1, [text("上传模块收尾: 派 Claude Code 补单测, 另一个 Claude Code 审查 Net.kt, Codex 修文档死链, 你自己改 TransferService。")]),
    upd(sid, { sessionUpdate: "agent_thought_chunk", content: text("三块彼此独立, 各派一个子 Agent, 让它们改不同的文件。") }),
    upd(sid, { sessionUpdate: "tool_call", toolCallId: "la", title: `${TOOL_ORCH}list_agents`, kind: "other", status: "completed", rawInput: {} }),
    spawnCall(sid, KID_DONE, 1),
    spawnCall(sid, KID_WAIT, 2),
    spawnCall(sid, KID_ERR, 3),
    say(sid, "已派出三个子 Agent: 单测, 审查, 文档死链。我先改 TransferService, 它们做完会把结果交回来。"),
    end(1),
    prompt(sid, 2, [{ ...text(wake), _meta: { hxOrch: { children: [KID_DONE] } } }]),
    say(sid, "单测已由 Claude Code 补好并通过。审查那边在等你批准它运行 git diff; 文档死链的 Codex 子 Agent 因为额度出错, 稍后我再派一次。"),
    end(2),
  ];
}

function kidLog(sid: string): JsonRpc[] {
  const t = TASKS[sid]!;
  const head = { ...text(`[HX-AIOA 子任务] 你是 ${CODEX} 派出的子 Agent, 只做下面这件事。`), _meta: { [HANDOFF.meta]: true } };
  const first = prompt(sid, 1, [head, text(t.task)]);
  if (sid === KID_DONE) return [first, upd(sid, { sessionUpdate: "tool_call", toolCallId: "k1", title: "./gradlew :app:testDebugUnitTest", kind: "execute", status: "completed", rawInput: { command: "./gradlew :app:testDebugUnitTest" } }), say(sid, RESULT), end(1)];
  if (sid === KID_WAIT) return [first, upd(sid, { sessionUpdate: "tool_call", toolCallId: "k2", title: "git diff client/android/Net.kt", kind: "execute", status: "pending", rawInput: { command: "git diff client/android/Net.kt" } })];
  return [first, { jsonrpc: RPC, id: 1, error: { code: -32603, message: ERR } }];
}

const kidInfo = (sid: string, i: number): Partial<SessionInfo> => ({ parent: { sid: PARENT, agent: CODEX }, created: T0 + (i + 1) * 1000, ...(TASKS[sid]!.agent === "codex" ? { instance: "codex", agent: CODEX } : {}) });

export function orchScenes(): OrchScene[] {
  return [
    { id: PARENT, title: "上传模块收尾 (编排)", state: "idle", log: parentLog(), extra: { instance: "codex", agent: CODEX, created: T0 } },
    { id: KID_DONE, title: TASKS[KID_DONE]!.title, state: "idle", log: kidLog(KID_DONE), extra: kidInfo(KID_DONE, 0) },
    {
      id: KID_WAIT,
      title: TASKS[KID_WAIT]!.title,
      state: "waiting",
      log: kidLog(KID_WAIT),
      extra: { ...kidInfo(KID_WAIT, 1), pending: 1 },
      card: (host, cwd) => ({
        rid: "ro3",
        sid: KID_WAIT,
        host,
        agent: CLAUDE,
        title: TASKS[KID_WAIT]!.title,
        cwd,
        branch: "oa_3",
        at: Date.now(),
        tool: { kind: "execute", title: "git diff client/android/Net.kt", content: "git diff client/android/Net.kt", locations: [] },
        goal: TASKS[KID_WAIT]!.task,
        last: "",
        risk: "low",
        why: ["只读"],
        changed: 0,
        options: [
          { optionId: "allow", kind: "allow_once", name: "允许" },
          { optionId: "always", kind: "allow_always", name: "总是允许" },
          { optionId: "reject", kind: "reject_once", name: "拒绝" },
        ],
      }),
    },
    { id: KID_ERR, title: TASKS[KID_ERR]!.title, state: "error", log: kidLog(KID_ERR), extra: { ...kidInfo(KID_ERR, 2), err: ERR } },
  ];
}

const statusOf = (s: SessionInfo): AgOrchStatus => (s.state === "running" || s.state === "starting" ? "running" : s.state === "waiting" || s.pending > 0 ? "waiting_approval" : s.state === "error" ? "error" : "done");

/** hx orch/list: 同探针 (父会话, 派出的子会话与结果, 可派的 Agent) */
export function mockOrchList(sessions: readonly SessionInfo[], sid: string): AgOrchList {
  const me = sessions.find((s) => s.id === sid);
  const children = sessions
    .filter((x) => x.parent?.sid === sid)
    .map((x) => ({ id: x.id, agent: x.agent, title: x.title, status: statusOf(x), ...(x.id === KID_DONE ? { result: RESULT } : {}), ...(x.err ? { err: x.err } : {}) }));
  return { ...(me?.parent ? { parent: me.parent } : {}), children, agents: [{ id: "claude", name: CLAUDE, kind: "claude" }, { id: "codex", name: CODEX, kind: "codex" }] };
}
