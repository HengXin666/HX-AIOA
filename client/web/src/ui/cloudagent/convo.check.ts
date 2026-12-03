// 云 Agent 对话页纯逻辑自测: node --import tsx client/web/src/ui/cloudagent/convo.check.ts (不进应用包)
import type { CloudMessage } from "@hx-aioa/protocol";
import { landed, upsertEvent } from "./convo";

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

// 逐字收尾: 列表里有这条 (id 带不带 hark_ 前缀, 或正文一样) 才换掉临时气泡
const done: CloudMessage = { id: "m9", role: "assistant", text: "好了", blocks: [], createdAt: 3 };
eq(landed([done], { messageId: "hark_m9", text: "半截" }), true, "去掉 hark_ 前缀同 id");
eq(landed([done], { messageId: "x", text: " 好了 " }), true, "正文相同");
eq(landed([mine, done], { messageId: "x", text: "你好" }), false, "只认回复不认自己发的");
eq(landed([done, mine], { messageId: "x", text: "好了" }), false, "自己发的之前的旧回复不算");
eq(landed([], { messageId: "m9", text: "" }), false, "列表里还没有");

console.log(`convo.check: ${n} 项通过`);
