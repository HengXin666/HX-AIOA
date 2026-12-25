// 空闲分组折叠态自测 (#1503): node --import tsx client/web/src/ui/shell/agent-board-fold.check.ts (不进应用包)
export {};
const kv = new Map<string, string>([["aioa.agentBoard.folded", JSON.stringify(["idle", "working", 3])]]);
globalThis.localStorage ??= { getItem: (k: string) => kv.get(k) ?? null, setItem: (k: string, v: string) => void kv.set(k, String(v)), removeItem: (k: string) => void kv.delete(k) } as Storage;
const { agentBoardFold } = await import("./agent-board-fold");

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}

ok(agentBoardFold.get().has("idle"), "上次收起的空闲, 刷新后仍收起");
ok(!agentBoardFold.get().has("working"), "工作中不能收起, 本机存了也不认");
let heard = 0;
const off = agentBoardFold.on(() => heard++);
agentBoardFold.toggle("idle");
ok(!agentBoardFold.get().has("idle") && heard === 1, "点一下展开, 订阅者 (另一处列表) 跟着变");
ok(kv.get("aioa.agentBoard.folded") === "[]", "展开也写回本机");
agentBoardFold.toggle("working");
ok(!agentBoardFold.get().has("working") && heard === 1, "点工作中不收起, 也不通知");
agentBoardFold.toggle("idle");
ok(agentBoardFold.get().has("idle") && kv.get("aioa.agentBoard.folded") === '["idle"]', "再点收起并存本机");
off();
agentBoardFold.toggle("idle");
ok(heard === 2, "退订后不再通知");

console.log(`agent-board-fold.check: ${n} 项通过`);
