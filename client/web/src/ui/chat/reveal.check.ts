// 跳到原消息的步骤自测 (#2118 #2126): node --import tsx client/web/src/ui/chat/reveal.check.ts (不进应用包); 用例与安卓 MsgRevealTest 同一份
import { REVEAL_TEXT, revealStep, seqNow, type RevealLocal, type RevealPlace, type RevealStep } from "@hx-aioa/protocol";
import CASES from "../../../../../protocol/fixtures/msg-reveal/cases.json";

let n = 0;
function same(a: unknown, b: unknown, what: string): void {
  n++;
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`失败: ${what}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
}
type In = { here: RevealPlace; at: RevealPlace | null; local: RevealLocal; target: number; pages: number };
const FX = CASES as unknown as { base: In; cases: { name: string; in: Partial<In>; out: RevealStep }[] };
for (const c of FX.cases) {
  const x = { ...FX.base, ...c.in };
  same(revealStep(x.here, x.at, x.local, x.target, x.pages), c.out, c.name);
}
// 每种找不到都有一句话, 两端照它显示
for (const c of FX.cases) if (c.out.kind === "gone") same(typeof REVEAL_TEXT[c.out.why], "string", `找不到的原因有文案: ${c.out.why}`);

// 同 id 换新 seq 的别名链 (#2230): 一路换到最新, 没记过的原样, 成环不卡死
const moved = new Map([[10, 20], [20, 30], [40, 41], [41, 40]]);
same(seqNow(moved, 10), 30, "换过两次 seq 一路换到最新");
same(seqNow(moved, 30), 30, "当前 seq 原样");
same(seqNow(moved, 99), 99, "没记过别名的原样");
same([40, 41].includes(seqNow(moved, 40)), true, "成环时停下不卡死");

console.log(`reveal ok (${n})`);
