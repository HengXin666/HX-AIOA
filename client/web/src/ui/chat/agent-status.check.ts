// 云 Agent 状态与列表行次行自测: node --import tsx client/web/src/ui/chat/agent-status.check.ts (不进应用包)
import type { ChatAgent } from "@hx-aioa/protocol";

const kv = new Map<string, string>();
globalThis.localStorage ??= { getItem: (k: string) => kv.get(k) ?? null, setItem: (k: string, v: string) => void kv.set(k, String(v)), removeItem: (k: string) => void kv.delete(k) } as Storage;
const { agentStatus, rowParts } = await import("./agent-status");

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const NOW = 1_800_000_000_000;
const poll = { keyId: "k1", sourceId: "src_build", name: "Codex 早报", reads: [], joined: NOW - 3_600_000, active: NOW - 3 * 60_000 } as unknown as ChatAgent;

ok(agentStatus(poll, true, NOW).label === "在听", "在听由行尾胶囊说明");
ok(rowParts(agentStatus(poll, true, NOW)).length === 0, "在听的行次行不再写 正在监听 (#600)");
ok(rowParts(agentStatus(poll, false, NOW)).join(" · ") === "3 分钟前活跃", "不在听时胶囊放不下的说明仍在次行 (#600)");
ok(rowParts(agentStatus(poll, true, NOW), "下次 09:00").join(" · ") === "下次 09:00", "在听时下次运行时间照旧接在次行");
ok(agentStatus(poll, true, NOW, { state: "working", live: "正在执行 读群" }).label === "工作中", "presence 里在干活才写工作中 (#1490)");
ok(agentStatus(poll, false, NOW).label === "活跃", "24 小时内动过只是活跃, 不冒充工作中 (#1490)");
ok(agentStatus(poll, false, NOW, { state: "timeout" }).label === "活跃", "超时了不再写工作中");

console.log(`agent-status.check: ${n} 项通过`);
