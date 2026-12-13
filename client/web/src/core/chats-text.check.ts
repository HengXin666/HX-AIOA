// 正文拼接自测 (#676): node --import tsx client/web/src/core/chats-text.check.ts (不进应用包)
import { textOf, type Message } from "./chats";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}

const msg = (kind: string, title: string, summary?: string) => ({ id: "e", seq: 1, ts: 1, kind, source: { id: "user:u", name: "主人" }, priority: "happening", data: { title, severity: "normal", summary } }) as unknown as Message;

ok(textOf(msg("event", "第一段", "第一段\n\n第二段")) === "第一段\n\n第二段", "多行消息气泡, 复制, 转发的正文首段不重复");
ok(textOf(msg("event", "构建失败", "main 上第 3 步")) === "构建失败\nmain 上第 3 步", "标题与摘要不重叠时两段都在");
ok(textOf(msg("event", "单行")) === "单行", "单行消息原样");
ok(textOf(msg("report", "昨日日报", "昨日日报: 1.2 万次")) === "昨日日报\n昨日日报: 1.2 万次", "报告保留标题行");

console.log(`正文拼接自测通过 ${n} 项`);
