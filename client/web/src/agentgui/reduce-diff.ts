import type { Item, Tool } from "./reduce";

// 时间线的纯计算: 工作组, 同文件合并, 行级 diff, 统一 diff 切文件 (从 reduce.ts 拆出, reduce.ts 再导出)
// 工作组: 一轮里连续的工具与思考; 文字回答把它们隔开
export type Segment = { t: "group"; key: string; items: Item[] } | { t: "item"; item: Item };
const GROUPED = new Set(["tool", "thought"]);

export function segments(items: Item[]): Segment[] {
  const out: Segment[] = [];
  for (const it of items) {
    const last = out[out.length - 1];
    if (GROUPED.has(it.t)) {
      if (last?.t === "group") last.items.push(it);
      else out.push({ t: "group", key: `g${it.key}`, items: [it] });
    } else out.push({ t: "item", item: it });
  }
  return out;
}

// 同一文件连续同类操作合并成一行 (x N)
export type ToolRow = { key: string; kind: string; tools: Tool[] };
export function mergeTools(tools: Tool[]): ToolRow[] {
  const rows: ToolRow[] = [];
  for (const tool of tools) {
    const last = rows[rows.length - 1];
    const path = tool.locations[0]?.path;
    const lastTool = last?.tools[last.tools.length - 1];
    if (last && path && last.kind === tool.kind && (tool.kind === "read" || tool.kind === "edit") && lastTool?.locations[0]?.path === path) last.tools.push(tool);
    else rows.push({ key: tool.id, kind: tool.kind, tools: [tool] });
  }
  return rows;
}

export type DiffStat = { add: number; del: number };
export function diffStat(tool: Tool): DiffStat {
  let add = 0;
  let del = 0;
  for (const c of tool.content) {
    if (c.type !== "diff") continue;
    const d = lineDiff(c.oldText ?? "", c.newText);
    add += d.filter((l) => l.op === "+").length;
    del += d.filter((l) => l.op === "-").length;
  }
  return { add, del };
}

export type DiffLine = { op: "+" | "-" | " "; text: string };
const LCS_LIMIT = 4_000_000;

// 行级 LCS; 太大时退化成整段删除 + 整段新增
export function lineDiff(a: string, b: string): DiffLine[] {
  const x = a ? a.split("\n") : [];
  const y = b ? b.split("\n") : [];
  let s = 0;
  while (s < x.length && s < y.length && x[s] === y[s]) s++;
  let ex = x.length;
  let ey = y.length;
  while (ex > s && ey > s && x[ex - 1] === y[ey - 1]) {
    ex--;
    ey--;
  }
  const head: DiffLine[] = x.slice(0, s).map((text) => ({ op: " ", text }));
  const tail: DiffLine[] = x.slice(ex).map((text) => ({ op: " ", text }));
  const xs = x.slice(s, ex);
  const ys = y.slice(s, ey);
  if (xs.length * ys.length > LCS_LIMIT) return [...head, ...xs.map((text) => ({ op: "-" as const, text })), ...ys.map((text) => ({ op: "+" as const, text })), ...tail];
  const w = ys.length + 1;
  const dp = new Uint32Array((xs.length + 1) * w);
  for (let i = xs.length - 1; i >= 0; i--) for (let j = ys.length - 1; j >= 0; j--) dp[i * w + j] = xs[i] === ys[j] ? (dp[(i + 1) * w + j + 1] as number) + 1 : Math.max(dp[(i + 1) * w + j] as number, dp[i * w + j + 1] as number);
  const mid: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < xs.length && j < ys.length) {
    if (xs[i] === ys[j]) {
      mid.push({ op: " ", text: xs[i] as string });
      i++;
      j++;
    } else if ((dp[(i + 1) * w + j] as number) >= (dp[i * w + j + 1] as number)) mid.push({ op: "-", text: xs[i++] as string });
    else mid.push({ op: "+", text: ys[j++] as string });
  }
  while (i < xs.length) mid.push({ op: "-", text: xs[i++] as string });
  while (j < ys.length) mid.push({ op: "+", text: ys[j++] as string });
  return [...head, ...mid, ...tail];
}

// 统一 diff 文本按文件切开
export type FileDiff = { path: string; lines: DiffLine[]; add: number; del: number };
export function parseUnified(text: string): FileDiff[] {
  const out: FileDiff[] = [];
  let cur: FileDiff | null = null;
  for (const line of text.split("\n")) {
    if (line.startsWith("diff --git ")) {
      cur = { path: line.replace(/^diff --git a\/(.*) b\/.*$/, "$1"), lines: [], add: 0, del: 0 };
      out.push(cur);
      continue;
    }
    if (!cur) continue;
    if (line.startsWith("+++ ") || line.startsWith("--- ") || line.startsWith("index ")) continue;
    if (line.startsWith("@@")) cur.lines.push({ op: " ", text: line });
    else if (line.startsWith("+")) {
      cur.add++;
      cur.lines.push({ op: "+", text: line.slice(1) });
    } else if (line.startsWith("-")) {
      cur.del++;
      cur.lines.push({ op: "-", text: line.slice(1) });
    } else cur.lines.push({ op: " ", text: line.slice(1) });
  }
  return out;
}
