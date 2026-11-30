// R13 ACP 细节自测: codex 审批选项译名, Agent 自己跑的命令输出 (_meta.terminal_*), 停止后全 0 用量, 断线时工具不转圈, 额度恢复时间, 软换行
// node --import tsx client/web/src/agentgui/acp.check.ts (不进应用包)
import { optionZh } from "./perm-text";
import { Reducer, type Turn } from "./reduce";
import { remarkSoftBreaks } from "./softbreaks";
import { termMeta } from "./term-meta";
import { toMessages } from "./toAgent";
import { resetText, settle, turnError } from "./turn";
import type { LogItem } from "./types";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}

const RPC = "2.0";
const TID = "call-36e4";
const up = (seq: number, update: Record<string, unknown>): LogItem => ({ seq, at: seq * 10, m: { jsonrpc: RPC, method: "session/update", params: { sessionId: "x", update } } });
const prompt = (seq: number): LogItem => ({ seq, at: seq * 10, m: { jsonrpc: RPC, id: "p1", method: "session/prompt", params: { prompt: [{ type: "text", text: "跑一下" }] } } });
const done = (seq: number, result: Record<string, unknown>): LogItem => ({ seq, at: seq * 10, m: { jsonrpc: RPC, id: "p1", result } });

// codex-acp 的审批选项全译成中文
ok(optionZh("Yes, proceed") === "允许一次", "Yes, proceed");
ok(optionZh("Yes, and don't ask again for commands that start with `touch /tmp/a.txt`") === '允许, 以 "touch /tmp/a.txt" 开头的命令以后不再问', "commands that start with");
ok(optionZh("No, and tell Codex what to do differently") === "拒绝并说明", "tell Codex");
ok(optionZh("Yes, and don't ask again for rtk ls * commands") === "允许, rtk ls * 命令以后不再问", "Claude 的 commands 规则不受影响");

// _meta 里的终端输出: 增量拼接, 退出码
const a = termMeta(undefined, { terminal_output_delta: { data: "a\n" } });
const b = termMeta(a ?? undefined, { terminal_output_delta: { data: "b\n" }, terminal_exit: { exit_code: 2, signal: null } });
ok(a?.out === "a\n" && b?.out === "a\nb\n" && b?.exit?.exitCode === 2, "termMeta 拼接与退出码");
ok(termMeta(undefined, { terminal_info: { terminal_id: TID } }) === null, "只有 terminal_info 时不动");

const tool = { toolCallId: TID, kind: "execute", title: "ls", status: "in_progress", content: [{ type: "terminal", terminalId: TID }], rawInput: { command: "ls" }, _meta: { terminal_info: { terminal_id: TID } } };
const r = new Reducer([
  prompt(1),
  up(2, { sessionUpdate: "tool_call", ...tool }),
  up(3, { sessionUpdate: "tool_call_update", toolCallId: TID, _meta: { terminal_output_delta: { data: "第一行\n" } } }),
  up(4, { sessionUpdate: "tool_call_update", toolCallId: TID, status: "completed", _meta: { terminal_output_delta: { data: "第二行\n" }, terminal_exit: { exit_code: 0, signal: null, terminal_id: TID } } }),
  done(5, { stopReason: "end_turn", usage: { inputTokens: 0, outputTokens: 0, cachedReadTokens: 0, cachedWriteTokens: 0, totalTokens: 0 } }),
]);
const msgs = toMessages(r.view.turns);
const call = msgs.flatMap((m) => m.parts).find((p) => p.type === "tool");
ok(call?.type === "tool" && call.call.output === "第一行\n第二行\n", "codex 命令的输出进工具行");
ok(call?.type === "tool" && call.call.exitCode === 0, "退出码进工具行");
ok(r.view.turns[0]?.usage === undefined, "全 0 的 usage 当没有 (脚注不写 0 tokens)");
const asst = msgs.find((m) => m.role === "assistant");
ok(asst?.usage?.outputTokens === undefined, "助手消息不带 0 tokens");
const r2 = new Reducer([prompt(1), done(2, { stopReason: "end_turn", usage: { inputTokens: 5, outputTokens: 7 } })]);
ok(r2.view.turns[0]?.usage?.output === 7, "有数的 usage 照记");

// 断线 / 出错: 还开着的工具标中断, 不转圈
const open = new Reducer([prompt(1), up(2, { sessionUpdate: "tool_call", ...tool })]).view.turns;
const lost = settle(open, { state: "running", updated: 5 }, { lost: true });
const lt = lost[0]?.items.find((i) => i.t === "tool");
ok(lt?.t === "tool" && lt.tool.status === "interrupted", "断线时开着的工具标中断");
ok(open[0]?.items.find((i) => i.t === "tool")?.t === "tool" && (open[0]?.items.find((i) => i.t === "tool") as { tool: { status: string } }).tool.status === "in_progress", "只改显示, 不改原轮");
const errd = settle(open, { state: "error", updated: 50, err: "Agent 进程退出" });
const et = errd[0]?.items.find((i) => i.t === "tool");
ok(et?.t === "tool" && et.tool.status === "interrupted", "会话出错结束的轮: 工具不转圈");

// 额度恢复时间
const now = new Date(2026, 10, 30, 20, 0).getTime();
const H = 3_600_000;
ok(resetText(now + 2.5 * H, now) === "预计 今天 22:30 恢复 (约 2 小时 30 分钟后)", resetText(now + 2.5 * H, now));
ok(resetText(now + 10 * H, now).startsWith("预计 明天 06:00 恢复"), resetText(now + 10 * H, now));
ok(resetText(now + 5 * 24 * H, now).includes("5 天后"), "几天后");
ok(resetText(now - 1, now) === "额度应该已经恢复, 可以重试", "已过");
const ended: Turn = { key: "t", seq: 1, user: null, items: [{ t: "error", key: "e", msg: "usage_limit: You've hit your usage limit. Try again in 2h 30m." }], running: false, stop: "error", start: 1, end: 2 };
const te = turnError(ended, { state: "error", updated: 3, err: "usage_limit: x", errInfo: { kind: "usage_limit", resetAt: now + H } });
ok(te?.resetAt === now + H && te.title.startsWith("额度不足"), "额度用完的错误带恢复时间");
ok(turnError({ ...ended, items: [{ t: "error", key: "e", msg: "boom" }] }, { state: "error", updated: 3, err: "boom", errInfo: { kind: "usage_limit", resetAt: now } })?.resetAt === undefined, "别的错误不带");

// 软换行: 段落里的 \n 变成 break, 代码不动
type N = { type: string; value?: string; children?: N[] };
const tree: N = { type: "root", children: [{ type: "paragraph", children: [{ type: "text", value: "1\n2\n3" }] }, { type: "code", value: "a\nb" }] };
remarkSoftBreaks()(tree);
const para = tree.children?.[0]?.children ?? [];
ok(para.map((x) => x.type).join(",") === "text,break,text,break,text", "软换行变 break");
ok(tree.children?.[1]?.value === "a\nb", "代码块不动");

console.log(`acp.check: ${n} 项通过`);
