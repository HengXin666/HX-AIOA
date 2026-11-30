// 排队自测: node --import tsx client/web/src/agentgui/queue.check.ts (不进应用包)
import { queueOps } from "./queue-diff";
import type { ContentBlock } from "./types";

let n = 0;
function eq(got: unknown, want: unknown, what: string): void {
  n++;
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`失败: ${what}: ${JSON.stringify(got)}`);
}

const a: ContentBlock[] = [{ type: "text", text: "a" }];
const b: ContentBlock[] = [{ type: "text", text: "b" }];
const c: ContentBlock[] = [{ type: "image", data: "x", mimeType: "image/png" }];
const d: ContentBlock[] = [{ type: "text", text: "d" }];
const cur = [
  { id: "qa", blocks: a },
  { id: "qb", blocks: b },
  { id: "qc", blocks: c },
];
eq(queueOps(cur, [a, b, c, d]), [{ m: "queue/add", blocks: d }], "追加");
eq(queueOps(cur, [b, c]), [{ m: "queue/remove", id: "qa" }], "发出队首");
eq(queueOps(cur, [a, c]), [{ m: "queue/remove", id: "qb" }], "删中间");
eq(queueOps(cur, [c, a, b]), [{ m: "queue/move", id: "qc", index: 0 }], "插话退回挪到第一个");
eq(queueOps(cur, [b, a]), [{ m: "queue/remove", id: "qc" }, { m: "queue/move", id: "qb", index: 0 }], "删 + 调序");
eq(queueOps(cur, [a, b, c]), [], "不变");
eq(queueOps([], [a]), [{ m: "queue/add", blocks: a }], "空队列加一条");
// 内容一样但不是同一个对象: 当新条目
eq(queueOps(cur.slice(0, 1), [[{ type: "text", text: "a" }]]), [{ m: "queue/remove", id: "qa" }, { m: "queue/add", blocks: [{ type: "text", text: "a" }] }], "按身份认条目");
console.log(`queue.check: ${n} 项通过`);
