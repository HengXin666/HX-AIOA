// 回合卡 看对话 定位自测 (#2120 一): node --import tsx client/web/src/ui/cloudagent/turn-focus.check.ts (不进应用包)
import { TURN_FOCUS_SLACK_MS, turnFocus } from "@hx-aioa/protocol";

let n = 0;
function eq(got: unknown, want: unknown, what: string): void {
  n++;
  if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`失败: ${what}: ${JSON.stringify(got)}`);
}
const r = (id: string, ts: number, mine = false) => ({ id, ts, mine });
const at = 100_000;
const rows = [r("q1", 10_000, true), r("a1", 20_000), r("q2", 90_000, true), r("a2", at), r("q3", 300_000, true), r("a3", 310_000)];

eq(turnFocus(rows, at, true), { kind: "row", id: "q2" }, "定位到开卡之前最后一条我送进的, 不是之后的下一回合");
eq(turnFocus([r("q2", at + TURN_FOCUS_SLACK_MS, true)], at, false), { kind: "row", id: "q2" }, "网关落库时间略晚于开卡也算");
eq(turnFocus([r("q3", 300_000, true), r("a3", 310_000)], at, true), { kind: "older" }, "已加载的都晚于这一回合, 还能翻就往前翻");
eq(turnFocus([r("q3", 300_000, true)], at, false), { kind: "none" }, "翻到头也没有: 停在底部");
eq(turnFocus([r("a0", 50_000)], at, false), { kind: "none" }, "只有 Agent 的回复不算起点");
eq(turnFocus([], at, true), { kind: "older" }, "空页还能翻就翻");

console.log(`turn-focus 自测通过 ${n} 项`);
