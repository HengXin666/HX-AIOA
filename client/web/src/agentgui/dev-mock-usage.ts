import type { AgUsageSummary, AgUsageTokens } from "@hx-aioa/protocol";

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
    quotas: [
      { provider: "claude", name: "Claude Max", plan: "Max 5x", user: "hx", windows: [{ name: "5 小时", display: "62%", used: 38, resetsAt: new Date(Date.now() + 2.4 * 3600e3).toISOString() }, { name: "每周", used: 21 }] },
      { provider: "codex", name: "ChatGPT", plan: "Plus", windows: [{ name: "5 小时", display: "88%", used: 12, resetsAt: new Date(Date.now() + 4.1 * 3600e3).toISOString() }] },
    ],
  };
}
