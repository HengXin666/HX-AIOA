// 回合失败结束自测: node --import tsx client/web/src/agentgui/turn.check.ts (不进应用包)
import { Reducer, type Turn } from "./reduce";
import { settle, turnError, turnRunning } from "./turn";
import { STOP_LOST, TXT_CONN_LOST, TXT_RESUME_FAILED, TXT_STOPPING } from "./timeline-const";
import type { LogItem } from "./types";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}

const prompt = (seq: number, at: number): LogItem => ({ seq, at, m: { jsonrpc: "2.0", id: "p1", method: "session/prompt", params: { prompt: [{ type: "text", text: "hi" }] } } });
const BAL = "Internal error: turn failed: Insufficient Balance (request_id: x)";

// 1. 回包带错误: 轮结束, 报额度不足
const r1 = new Reducer([prompt(1, 100), { seq: 2, at: 110, m: { jsonrpc: "2.0", id: "p1", error: { code: -32603, message: BAL } } }]);
const t1 = r1.view.turns[0] as Turn;
ok(!turnRunning(t1, { state: "error", updated: 111, err: `usage_limit: ${BAL}` }), "回包报错后不再工作中");
const e1 = turnError(t1, { state: "error", updated: 111, err: `usage_limit: ${BAL}` });
ok(e1?.title.includes("额度不足") && e1.msg === BAL && e1.code === "-32603", "额度不足的标题与原文");

// 2. 回包丢了 (探针重启 / 断线), 会话已是 error: 轮按会话状态结束, 错误取会话 err
const t2 = new Reducer([prompt(1, 100)]).view.turns[0] as Turn;
ok(t2.running, "只有 prompt 时轮还在跑");
ok(turnRunning(t2, { state: "running", updated: 101 }), "会话 running 时照旧工作中");
ok(!turnRunning(t2, { state: "error", updated: 120, err: `usage_limit: ${BAL}` }), "会话 error 晚于轮开始: 结束");
ok(!turnRunning(t2, { state: "closed", updated: 120 }), "会话 closed 晚于轮开始: 结束");
ok(turnRunning(t2, { state: "error", updated: 90, err: "旧错误" }), "旧的 error (轮开始之前) 不结束新一轮");
ok(turnError(t2, { state: "error", updated: 120, err: `usage_limit: ${BAL}` })?.msg === BAL, "没有错误项时用会话 err");
ok(turnError(t2, { state: "closed", updated: 120 }) === null, "closed 没有错误不报");

// 2b. 时间线: 补结束与会话错误, 不重复已有错误项, 不动还在跑的轮
const s2 = settle([t2], { state: "error", updated: 120, err: `usage_limit: ${BAL}` });
const l2 = s2[0] as Turn;
ok(!l2.running && l2.stop === "error" && l2.end === 120 && l2.items.some((i) => i.t === "error"), "settle 结束并补错误项");
ok(turnError(l2, { state: "error", updated: 120, err: `usage_limit: ${BAL}` })?.msg.endsWith(BAL), "补出的错误项能被读出");
ok(settle([t2], { state: "running", updated: 101 })[0] === t2, "还在跑原样返回");
ok((settle([t1], { state: "error", updated: 111, err: BAL })[0] as Turn).items.length === 1, "已有错误项不重复");

// 3. 不该报错的情况
ok(turnError(t2, { state: "running", updated: 101 }) === null, "还在跑不报错");
ok(turnError(undefined, { state: "error", updated: 1, err: "auth_required: 需要登录" }) === null, "未登录交给登录卡");
ok(turnError(undefined, { state: "error", updated: 1, err: "spawn ENOENT" })?.title === "这一轮出错了", "没有轮时也报会话错误");
const t3 = new Reducer([prompt(1, 100), { seq: 2, at: 110, m: { jsonrpc: "2.0", id: "p1", result: { stopReason: "end_turn" } } }]).view.turns[0] as Turn;
ok(turnError(t3, { state: "idle", updated: 111 }) === null, "正常结束不报错");
ok(!turnRunning(undefined, { state: "error", updated: 1 }) && turnRunning(undefined, { state: "starting", updated: 1 }), "没有轮时看会话状态");

// 4. 真实日志 (DeepSeek Harness 余额不足, /tmp/oa3 实测的 seq 7 与 13) 回放
const real: LogItem[] = [
  { seq: 7, at: 1795935063703, m: { jsonrpc: "2.0", id: "p1", method: "session/prompt", params: { sessionId: "ee4e", prompt: [{ type: "text", text: "记住口令: 松鼠58。只回复 好" }] } } },
  { seq: 13, at: 1795935064140, m: { jsonrpc: "2.0", id: "p1", error: { code: -32603, message: "Internal error: turn failed: Insufficient Balance (request_id: 51ae4574-99b1-4d92-8b80-fdeec5cb3ab3)" } } },
];
const t4 = new Reducer(real).view.turns.at(-1) as Turn;
const i4 = { state: "closed" as const, updated: 1795935070000, err: "usage_limit: Internal error: turn failed: Insufficient Balance (request_id: 51ae4574-99b1-4d92-8b80-fdeec5cb3ab3)" };
ok(!turnRunning(t4, i4) && turnError(t4, i4)?.title.includes("额度不足"), "真实余额不足日志");

// 5. 断线 / 正在停止 / 原会话恢复不了 (#126 R12)
const t5 = new Reducer([prompt(1, 100)]).view.turns[0] as Turn;
const lost5 = settle([t5], { state: "running", updated: 101 }, { lost: true })[0] as Turn;
ok(!lost5.running && lost5.stop === STOP_LOST && lost5.items.some((i) => i.t === "warn" && i.text === TXT_CONN_LOST), "断线: 停掉工作中, 留断线说明");
ok(!turnRunning(lost5, { state: "running", updated: 101 }) && turnError(lost5, { state: "running", updated: 101 }) === null, "断线不算还在跑, 也不报错");
ok(settle([t5], { state: "running", updated: 101 }, { lost: false })[0] === t5, "连回后按原样恢复");
const stop5 = settle([t5], { state: "running", updated: 101, stopping: true })[0] as Turn;
ok(stop5.running && stop5.items.some((i) => i.t === "warn" && i.text === TXT_STOPPING), "发了停止: 仍在跑, 标正在停止");
ok(settle([t3], { state: "idle", updated: 111, stopping: true })[0] === t3, "已结束的轮不标正在停止");
const rf = new Reducer([prompt(1, 100), { seq: 2, at: 110, m: { jsonrpc: "2.0", id: "p1", result: { stopReason: "end_turn" } } }, { seq: 3, at: 120, m: { jsonrpc: "2.0", method: "_hx/handoff", params: { from: "Claude Code", to: "Claude Code", reason: "resume_failed" } } }]);
ok(rf.view.turns[0]?.items.some((i) => i.t === "note" && i.text === TXT_RESUME_FAILED), "恢复失败开新会话: 一行说明, 不说换 Agent");

console.log(`turn.check: ${n} 项通过`);
