// 总览行自测 (#679): node --import tsx client/web/src/ui/overview/items.check.ts (不进应用包)
import type { OverviewItem } from "@hx-aioa/protocol";
import { rowOf } from "./items";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}

const item = (kind: string, title: string, summary?: string) =>
  ({ ids: ["e"], count: 1, ev: { id: "e", seq: 1, ts: 1, kind, source: { id: "user:u", name: "主人" }, priority: "happening", data: { title, severity: "normal", summary } } }) as unknown as OverviewItem;
const sub = (kind: string, title: string, summary?: string) => rowOf(item(kind, title, summary), 1).summary;

ok(sub("event", "第一段", "第一段\n\n第二段") === "第二段", "多行消息副行不重复首段");
ok(sub("event", "单行", "单行") === undefined, "单行消息没有副行");
ok(sub("event", "外部写入", "外部写入\n") === undefined, "摘要只多尾部换行时没有副行");
ok(sub("event", "构建失败", "main 上第 3 步") === "main 上第 3 步", "标题与摘要不重叠时副行原样");
ok(sub("event", "构建失败", "构建失败于 main") === "构建失败于 main", "只是同字开头不是首段时不截");
ok(sub("report", "昨日日报", "昨日日报: 1.2 万次") === "昨日日报: 1.2 万次", "报告副行是全文");
ok(sub("event", "**第一段**", "**第一段**\n第二段") === "第二段", "带 Markdown 标记的首段同样去掉");

console.log(`总览行自测通过 ${n} 项`);
