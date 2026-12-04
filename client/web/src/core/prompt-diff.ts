// 提示词与默认的逐行差异 (最长公共子序列), 给页面用 diff 代码块显示; 正文不长, 平方复杂度够用
export type DiffLine = { op: " " | "+" | "-"; text: string };

export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before.split("\n");
  const b = after.split("\n");
  const lcs = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      out.push({ op: " ", text: a[i]! });
      i++;
      j++;
    } else if (i < a.length && (j >= b.length || lcs[i + 1]![j]! >= lcs[i]![j + 1]!)) out.push({ op: "-", text: a[i++]! });
    else out.push({ op: "+", text: b[j++]! });
  }
  return out;
}

/** 统一格式的正文 (每行前缀 +, -, 空格), 交给 CodeBlock language="diff"。 */
export const diffText = (lines: DiffLine[]): string => lines.map((l) => `${l.op} ${l.text}`).join("\n");

/** 增删行数。 */
export const diffCount = (lines: DiffLine[]) => ({ add: lines.filter((l) => l.op === "+").length, del: lines.filter((l) => l.op === "-").length });
