// 进度卡显示模型自测 (#636, 切点 ui.chat.card.progress): node --import tsx client/web/src/ui/chat/progress-card.check.ts; 与安卓 ProgressCardTest 读同一份样例
import { parseProgressCard, progressFace, type ProgressCard, type ProgressFace } from "@hx-aioa/protocol";
import FACES from "../../../../../protocol/fixtures/progress-card/faces.json";

const FX = FACES as unknown as { name: string; card: ProgressCard; face: ProgressFace }[];
let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

for (const c of FX) {
  ok(same(progressFace(c.card), c.face), `${c.name}: 显示模型同样例`);
  ok(same(parseProgressCard(JSON.parse(JSON.stringify(c.card))), c.card), `${c.name}: 读回来不变`);
}
const face = (name: string) => FX.find((c) => c.name === name)!.face;
ok(face("需要你看").err === undefined && face("需要你看").ckpt?.tone === "warning", "卡点与 block 检查点同文时只画一行, 检查点警示色");
ok(face("卡点与检查点不同").err?.text.includes("non-fast-forward"), "卡点与检查点不同时多一行卡点");
ok(same(face("已完成").links.map((l) => l.label), ["Issue #12", "PR #40"]), "已完成带 issue 与 PR 外链");
ok(face("Hark 对话里派的").facts.some((x) => x.value === "在 Hark 对话里发需求, 它在那里回复"), "Hark 卡标在 Hark 对话里发需求");
ok(FX.every((c) => c.face.links.some((l) => l.label.startsWith("Issue"))), "每张卡都有 Issue 外链");
ok(face("在做").facts.every((x) => x.label !== "Hark"), "群里派给别的 Agent 的不带 Hark 说明");
ok(parseProgressCard({ issue: 1, agent: "x", state: "bogus" }) === null, "认不出的状态退回普通消息");
const RAW = /\b(start|step|exec|input)\b/;
ok(FX.every((c) => ![c.face.ckpt, c.face.now].some((l) => l && (RAW.test(l.label ?? "") || l.text === "start"))), "每张卡都没有 start / step 这类原始事件名");
ok(face("只有状态词的检查点").ckpt === undefined && face("只有状态词的检查点").plan?.step === "观测页支持部分移除", "只有状态词的检查点不画, 计划写正在做的计划项");
ok(face("上一步与最近动作").ckpt?.label === "上一步" && face("上一步与最近动作").now?.text.startsWith("跑了"), "上一步写做完的计划项, 最近一行写人话动作");
ok(face("最近命令失败").now?.tone === "warning", "最近命令失败是警示色");
console.log(`progress-card.check: ${n} 项通过`);
