import type { AgUsageQuota, AgUsageSummary, AgUsageTokens } from "@hx-aioa/protocol";
import type { JsonRpc, SessionInfo } from "./types";

// 只在 dev ?agmock 下用: usage/summary 的模拟回包, 形状照探针读 magpie 的结果 (数字是编的, 只用来看版式)
const t = (calls: number, input: number, output: number, cacheRead: number, cost: number): AgUsageTokens => ({ calls, errors: Math.round(calls / 80), input, output, cacheRead, cacheWrite: Math.round(input / 10), reasoning: Math.round(output / 3), cost });

export function mockUsage(p: { period?: string }): AgUsageSummary {
  const days = p.period === "today" ? 24 : p.period === "week" ? 7 : 30;
  const series = Array.from({ length: days }, (_, i) => ({ label: p.period === "today" ? `${String(i).padStart(2, "0")}:00` : `11-${String(i + 1).padStart(2, "0")}`, ...t(20 + ((i * 37) % 60), 30000 + ((i * 7919) % 90000), 9000 + ((i * 3571) % 20000), 900000 + ((i * 104729) % 1500000), 0.3 + ((i * 13) % 10) / 10) }));
  const sum = series.reduce((a, r) => ({ calls: a.calls + r.calls, errors: a.errors + r.errors, input: a.input + r.input, output: a.output + r.output, cacheRead: a.cacheRead + r.cacheRead, cacheWrite: a.cacheWrite + r.cacheWrite, reasoning: a.reasoning + r.reasoning, cost: a.cost + r.cost }), t(0, 0, 0, 0, 0));
  return {
    source: "magpie",
    period: p.period ?? "today",
    since: "2026-11-01T00:00:00+08:00",
    ...sum,
    ttftMs: 1840,
    bucket: p.period === "today" ? "hour" : "day",
    series,
    agents: [{ id: "claude", ...t(820, 1.9e6, 4.1e5, 9.8e7, 21.4) }, { id: "codex", ...t(310, 7.2e5, 1.6e5, 3.1e7, 6.2) }, { id: "dsh", ...t(140, 2.1e5, 5.2e4, 8.4e6, 0.9) }],
    models: [{ id: "claude-opus-4.5", ...t(600, 1.5e6, 3.2e5, 8.1e7, 19.8) }, { id: "gpt-5.1-codex", ...t(310, 7.2e5, 1.6e5, 3.1e7, 6.2) }, { id: "deepseek-v4.1-flash", ...t(360, 6.1e5, 1.4e5, 2.5e7, 2.5) }],
    sessions: 42,
    retried: 6,
    canceled: 3,
    decodeTps: 71,
    upload: { total: 3.1e8, system: 1.2e8, tools: 2.4e7, images: 8.1e6, down: 4.4e7 },
    accounts: [{ id: "claude · hx@example", provider: "claude", ...t(820, 1.9e6, 4.1e5, 9.8e7, 21.4) }, { id: "chatgpt · hx", provider: "codex", ...t(450, 9.3e5, 2.1e5, 3.9e7, 7.1) }],
    quotas: mockQuotas(),
  };
}

const H = 3600e3;
export const mockQuotas = (): AgUsageQuota[] => [
  { provider: "claude", name: "Claude Max", plan: "Max 5x", user: "hx", windows: [{ name: "5 小时", display: "62%", used: 38, resetsAt: new Date(Date.now() + 2.4 * H).toISOString() }, { name: "每周", used: 21 }] },
  { provider: "codex", name: "ChatGPT", plan: "Plus", windows: [{ name: "5 小时", display: "88%", used: 12, resetsAt: new Date(Date.now() + 4.1 * H).toISOString() }, { name: "每周", display: "57%", used: 43, resetsAt: new Date(Date.now() + 3.2 * 24 * H).toISOString() }] },
];

// Claude Code 在 usage_update._meta 里报的额度 (秒级时间戳, utilization 0-1)
export const claudeLimitMeta = (type: string, utilization: number, status = "allowed", inH = 2.4) => ({ "_claude/rateLimit": { status, rateLimitType: type, utilization, resetsAt: Math.round((Date.now() + inH * H) / 1000) } });

// 额度用完的会话: 5 小时窗口被拒, 探针从错误文本解析出恢复时间 (errInfo.resetAt)
const QUOTA_SID = "q1";
const QUOTA_RESET_H = 1.2;
export function quotaScene(): { id: string; title: string; state: SessionInfo["state"]; log: JsonRpc[]; extra: Partial<SessionInfo> } {
  const resetAt = Date.now() + QUOTA_RESET_H * H;
  const msg = `Claude AI usage limit reached|${Math.round(resetAt / 1000)}`;
  const upd = (update: Record<string, unknown>): JsonRpc => ({ jsonrpc: "2.0", method: "session/update", params: { sessionId: QUOTA_SID, update } });
  return {
    id: QUOTA_SID,
    title: "额度用完 (演示)",
    state: "error",
    log: [
      { jsonrpc: "2.0", id: 1, method: "session/prompt", params: { sessionId: QUOTA_SID, prompt: [{ type: "text", text: "把上传进度的单测补全" }] } },
      upd({ sessionUpdate: "usage_update", used: 18200, size: 200000, _meta: claudeLimitMeta("seven_day", 0.64, "allowed", 70) }),
      upd({ sessionUpdate: "usage_update", used: 18200, size: 200000, _meta: claudeLimitMeta("five_hour", 1, "rejected", QUOTA_RESET_H) }),
      { jsonrpc: "2.0", id: 1, error: { code: -32603, message: msg, data: { errorKind: "rate_limit", rateLimit: { status: "rejected", rateLimitType: "five_hour", resetsAt: Math.round(resetAt / 1000) } } } },
    ],
    extra: { err: `usage_limit: ${msg}`, errInfo: { kind: "usage_limit", resetAt } },
  };
}

// Agent 的提问表单 (ACP elicitation): 一轮里 Agent 问部署目标, 网页回包后这一轮结束
export const ELICIT_SID = "e1";
export function elicitScene(): { id: string; title: string; state: SessionInfo["state"]; log: JsonRpc[] } {
  const schema = {
    type: "object",
    required: ["target"],
    properties: {
      target: { type: "string", title: "部署到哪", enum: ["staging", "prod"], enumNames: ["预发", "正式"] },
      note: { type: "string", title: "备注", description: "写进发布记录" },
      notify: { type: "boolean", title: "发完通知群里", default: true },
    },
  };
  return {
    id: ELICIT_SID,
    title: "提问表单 (演示)",
    state: "waiting",
    log: [
      { jsonrpc: "2.0", id: 1, method: "session/prompt", params: { sessionId: ELICIT_SID, prompt: [{ type: "text", text: "把这次改动发出去" }] } },
      { jsonrpc: "2.0", method: "session/update", params: { sessionId: ELICIT_SID, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "构建好了, 发之前确认一下目标。" } } } },
      { jsonrpc: "2.0", id: 7, method: "elicitation/create", params: { sessionId: ELICIT_SID, mode: "form", message: "这次发到哪个环境?", requestedSchema: schema } },
    ],
  };
}
