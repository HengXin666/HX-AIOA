// 内联对话自测 (#861, 切点 ui.chat.message.fold-into-card / ui.message.card.fold): node --import tsx client/web/src/ui/chat/msg-conv.check.ts; 与安卓 MsgConvTest 读同一份样例
import { bridgeConvs, chainAgent, convFold, parseMsgCard, threadBlock, threadFoldLine, type BridgeThread, type ChainMsg, type ConvMsg } from "@hx-aioa/protocol";
import FX from "../../../../../protocol/fixtures/msg-card/convs.json";
import MULTI from "../../../../../protocol/fixtures/msg-card/thread-multi.json";

let n = 0;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const assert = {
  ok: (c: unknown, what: string) => {
    if (!c) throw new Error(`失败: ${what}`);
  },
  equal: (a: unknown, b: unknown, what: string) => assert.ok(a === b, `${what}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`),
  deepEqual: (a: unknown, b: unknown, what: string) => assert.ok(same(a, b), `${what}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`),
};
for (const c of FX.chain) {
  const by = new Map((c.msgs as (ChainMsg & { seq: number })[]).map((m) => [m.seq, m]));
  assert.equal(chainAgent(c.quote, (s) => by.get(s)), c.agent, c.name);
  n++;
}
for (const c of FX.convs) {
  const r = bridgeConvs(c.msgs as ConvMsg[]);
  assert.deepEqual([...r.threads.values()].flat(), c.threads, c.name);
  assert.deepEqual([...r.hidden].sort((a, b) => a - b), c.hidden, c.name);
  n++;
}
for (const f of FX.fold) {
  const v = convFold(f.n, f.open);
  assert.deepEqual([v.from, v.hidden, v.toggle ?? null], [f.from, f.hidden, f.toggle], `fold ${f.n} ${f.open}`);
  n++;
}
assert.equal(threadFoldLine("展开前面 2 条", "Grok", true), "Grok · 展开前面 2 条", "多 @ 的开合行带名字");
assert.equal(threadFoldLine("收起", "Grok", false), "收起", "只 @ 一个时不带名字");
n += 2;
const card = parseMsgCard({ state: "done", parts: [], segs: [{ id: "u1", role: "user", who: { name: "我" }, parts: [{ type: "markdown", text: "画只猫" }] }, { id: "x", role: "bot", parts: [] }] });
assert.ok(typeof card === "object" && card.segs?.length === 1 && card.segs[0]!.who?.name === "我", "段: 认不出的角色丢掉");
const old = parseMsgCard({ state: "done", parts: [{ type: "markdown", text: "旧" }] });
assert.ok(typeof old === "object" && old.segs === undefined, "旧卡片没有段");
n += 2;
// 一条 @ 几个 Agent 画成一块 (切点 ui.chat.thread.multi, #877 盲审): 与安卓 ThreadMultiTest 读同一份样例
for (const c of MULTI as { name: string; threads: BridgeThread[]; open: boolean; want: unknown }[]) {
  assert.deepEqual(threadBlock(c.threads, c.open), c.want, c.name);
  n++;
}
console.log(`msg-conv.check: ${n} 项通过`);
