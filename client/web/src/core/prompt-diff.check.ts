// 提示词与默认的逐行差异自测: node --import tsx client/web/src/core/prompt-diff.check.ts (不进应用包)
import { diffCount, diffText, lineDiff } from "./prompt-diff";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}

ok(lineDiff("a\nb\nc", "a\nb\nc").every((l) => l.op === " "), "相同正文没有增删");
ok(diffText(lineDiff("a\nb\nc", "a\nx\nc")) === "  a\n- b\n+ x\n  c", "改一行是先删后加");
const grow = diffCount(lineDiff("a\nb", "a\nb\nc\nd"));
ok(grow.add === 2 && grow.del === 0, "末尾加两行");
const empty = diffCount(lineDiff("a\nb\nc", ""));
ok(empty.add === 1 && empty.del === 3, "清空也是一行空行");
console.log(`prompt-diff: ${n} 项通过`);
