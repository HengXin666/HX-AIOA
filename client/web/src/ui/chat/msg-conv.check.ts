// 内联对话自测 (#861, 切点 ui.chat.message.fold-into-card / ui.message.card.fold): node --import tsx client/web/src/ui/chat/msg-conv.check.ts; 与安卓 MsgConvTest 读同一份样例
import { chainAgent, chatConvs, convsInCard, rootReplyLine, convFold, parseMsgCard, threadBlock, threadFoldLine, turnAsks, turnMoved, type BridgeThread, type ChainMsg, type ConvMsg } from "@hx-aioa/protocol";
import FX from "../../../../../protocol/fixtures/msg-card/convs.json";
import MULTI from "../../../../../protocol/fixtures/msg-card/thread-multi.json";
import ORDER from "../../../../../protocol/fixtures/msg-card/order.json";
import ASKS from "../../../../../protocol/fixtures/msg-card/turn-asks.json";
import MOVED from "../../../../../protocol/fixtures/msg-card/turn-moved.json";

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
// 群流顺序 (#904): 与安卓第二切片读同一份样例; 不变量: 画出来的行 (没藏的) 严格按 seq, 框里的消息都不早于框锚, 非桥接框是原地连着的一段
for (const c of ORDER as { name: string; bridge: string[]; msgs: ConvMsg[]; threads: unknown; hidden: number[]; roots: unknown[] }[]) {
  const r = chatConvs(c.msgs, (id) => c.bridge.includes(id));
  assert.deepEqual([...r.threads.values()].flat(), c.threads, c.name);
  assert.deepEqual([...r.hidden].sort((a, b) => a - b), c.hidden, c.name);
  assert.deepEqual([...r.roots].flatMap(([root, l]) => l.map((x) => ({ root, ...x }))), c.roots, c.name);
  const shown = c.msgs.map((m) => m.seq).filter((s) => !r.hidden.has(s));
  assert.ok(shown.every((s, i) => i === 0 || s > shown[i - 1]!), `${c.name}: 主流按 seq`);
  for (const [anchor, l] of r.threads) for (const t of l) assert.ok(t.replies[0] === anchor && t.replies.every((s) => s >= anchor), `${c.name}: 框锚在首条`);
  for (const [anchor, l] of r.threads) {
    if (c.bridge.includes(l[0]!.agent)) continue;
    const seqs = c.msgs.map((m) => m.seq);
    const at = seqs.indexOf(anchor);
    assert.deepEqual(seqs.slice(at, at + l[0]!.replies.length), l[0]!.replies, `${c.name}: 非桥接框原地连着`);
  }
  n++;
}
// 我那条收进回合卡 (#28146): 只 @ 一个 Agent 才收, 多 @ 留气泡; 与安卓 MsgConvTest 读同一份样例
for (const c of ASKS as { name: string; msgs: ConvMsg[]; asks: [number, number][]; hidden: number[] }[]) {
  assert.deepEqual([...turnAsks(c.msgs)], c.asks, c.name);
  const r = chatConvs(c.msgs, () => true);
  assert.deepEqual([...r.asks], c.asks, `${c.name}: chatConvs 带上`);
  assert.deepEqual([...r.hidden].sort((a, b) => a - b), c.hidden, `${c.name}: 群流不再单画`);
  for (const s of r.asks.values()) assert.ok(!r.roots.has(s), `${c.name}: 收进卡的那条不画已回复`);
  n++;
}
// 补充移进回合卡 (#29821): 卡插过的补充只在卡里画, 原位不留; 与安卓 MsgConvTest 读同一份样例
for (const c of MOVED as unknown as { name: string; msgs: ConvMsg[]; moved: [number, number][]; hidden: number[] }[]) {
  assert.deepEqual([...turnMoved(c.msgs)], c.moved, c.name);
  const r = chatConvs(c.msgs, () => true);
  assert.deepEqual([...r.moved], c.moved, `${c.name}: chatConvs 带上`);
  assert.deepEqual([...r.hidden].sort((a, b) => a - b), c.hidden, `${c.name}: 原位不留`);
  for (const s of r.moved.keys()) assert.ok(!r.roots.has(s), `${c.name}: 移进卡的那条不画已回复`);
  for (const [s] of c.moved) assert.ok(convsInCard(r).has(s), `${c.name}: 议题页也不单画`);
  n++;
}
assert.equal(rootReplyLine("Hark", 3, false), "已回复 3 条", "根上只 @ 一个");
assert.equal(rootReplyLine("Hark", 3, true), "Hark 已回复 3 条", "根上 @ 几个带名字");
n += 2;
console.log(`msg-conv.check: ${n} 项通过`);
