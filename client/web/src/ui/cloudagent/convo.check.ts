// 云 Agent 对话页纯逻辑自测: node --import tsx client/web/src/ui/cloudagent/convo.check.ts (不进应用包)
import type { CloudMessage } from "@hx-aioa/protocol";
import { upsertEvent } from "./convo";

let n = 0;
function eq(got: unknown, want: unknown, what: string): void {
  n++;
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`失败: ${what}: ${JSON.stringify(got)}`);
}

const mine: CloudMessage = { id: "r1", role: "user", text: "你好", blocks: [], createdAt: 1 };
const reply = { type: "message" as const, agentId: "p1", accountId: "a1", messageId: "r1", role: "assistant" as const, text: "在的", createdAt: 2 };

// BotArk 回显自己发的那条用的是回复的 id: 自己发的事件不插, 回复也不能盖掉同 id 的用户消息
eq(upsertEvent([], { ...reply, role: "user", text: "你好" }), [], "自己发的事件不插 (本地气泡顶着)");
eq(upsertEvent([mine], reply), [mine], "同 id 不同角色不合并");
eq(upsertEvent([], reply).map((m) => [m.id, m.role, m.text]), [["r1", "assistant", "在的"]], "新回复先插进列表");
eq(upsertEvent([], { ...reply, text: undefined }), [], "没带正文等重取");

console.log(`convo.check: ${n} 项通过`);
