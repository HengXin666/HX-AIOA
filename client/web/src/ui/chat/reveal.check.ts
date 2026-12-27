// 跳到原消息的步骤自测 (#2118): node --import tsx client/web/src/ui/chat/reveal.check.ts (不进应用包)
import { revealStep, type Place } from "./reveal-model";

let n = 0;
function same(a: unknown, b: unknown, what: string): void {
  n++;
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`失败: ${what}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
}
const room: Place = { channel: "100014" };
const topic: Place = { channel: "100014", topic: 29530 };
const MAX = 10;

same(revealStep(room, room, { has: true, more: true }, 0, MAX), { kind: "flash" }, "已在本地就高亮");
// 议题#29530 的现场: 群流第一页 20 条, 引用的 28757 在 22 条之前
same(revealStep(room, room, { has: false, more: true }, 0, MAX), { kind: "page" }, "在本群但没加载, 往前取一页而不是报不在记录里");
same(revealStep(room, room, { has: false, more: true }, MAX, MAX), { kind: "limit" }, "连翻到上限停下, 给继续加载");
same(revealStep(room, room, { has: false, more: false }, 3, MAX), { kind: "gone" }, "翻到头也没有才说找不到");
same(revealStep(room, topic, { has: false, more: true }, 0, MAX), { kind: "go", to: topic }, "原消息在议题里, 群流翻多少页都没有, 换到议题");
same(revealStep(topic, room, { has: false, more: true }, 0, MAX), { kind: "go", to: room }, "议题里引用群消息, 回群流定位");
same(revealStep(room, { channel: "100008" }, { has: false, more: true }, 0, MAX), { kind: "go", to: { channel: "100008" } }, "别的群的消息换过去");
same(revealStep(room, null, { has: false, more: true }, 0, MAX), { kind: "gone" }, "撤回 / 删除 / 读不到");
same(revealStep(topic, topic, { has: false, more: true }, 2, MAX), { kind: "page" }, "议题里同样往前翻");

console.log(`reveal ok (${n})`);
