// 文件模糊搜索的排序 (移植 t3code packages/shared/src/searchRanking.ts) 与全文搜索结果分组
// hx fs/files: 候选文件列表; hx fs/search: 全文搜索结果
export type AgFsFiles = { files: string[]; truncated: boolean; source: string };
export type AgSearchMatch = { path: string; line: number; col: number; text: string };
export type AgSearchResult = { matches: AgSearchMatch[]; truncated: boolean; timedOut?: boolean; engine: string };

// 分档: 完全相同 < 开头 < 词边界 < 包含 < 子序列; 档内按位置与长度罚分 (与 t3code 同值)
const TIER = { exact: 0, prefix: 1000, boundary: 2000, includes: 3000, fuzzy: 4000 };
// 文件名没命中, 改按整条路径打分时再加一档
const PATH_TIER = 5000;
const LEN_CAP = 64;
const BOUNDARY = [" ", "-", "_", ".", "/"];

function subsequence(value: string, q: string): number | null {
  let qi = 0;
  let first = -1;
  let prev = -1;
  let gap = 0;
  for (let i = 0; i < value.length && qi < q.length; i++) {
    if (value[i] !== q[qi]) continue;
    if (first < 0) first = i;
    if (prev >= 0) gap += i - prev - 1;
    prev = i;
    qi++;
  }
  if (qi < q.length) return null;
  const span = prev - first + 1 - q.length;
  return first * 2 + gap * 3 + span + Math.min(LEN_CAP, value.length - q.length);
}

// value 与 q 已小写; 不匹配返回 null, 分越小越靠前
export function scoreMatch(value: string, q: string): number | null {
  if (!value || !q) return null;
  if (value === q) return TIER.exact;
  const pen = Math.min(LEN_CAP, Math.max(0, value.length - q.length));
  if (value.startsWith(q)) return TIER.prefix + pen;
  let b: number | null = null;
  for (const m of BOUNDARY) {
    const i = value.indexOf(m + q);
    if (i >= 0 && (b === null || i + 1 < b)) b = i + 1;
  }
  if (b !== null) return TIER.boundary + b * 2 + pen;
  const inc = value.indexOf(q);
  if (inc >= 0) return TIER.includes + inc * 2 + pen;
  const f = subsequence(value, q);
  return f === null ? null : TIER.fuzzy + f;
}

const baseOf = (p: string) => p.slice(p.lastIndexOf("/") + 1);

// 查询带 "/" 时按整条路径排; 否则先比文件名, 文件名不中再比整条路径
export function scoreFile(file: string, query: string): number | null {
  const q = query.trim().toLowerCase().replace(/^@/, "").replace(/^\.\//, "");
  if (!q) return 0;
  const lower = file.toLowerCase();
  if (q.includes("/")) return scoreMatch(lower, q);
  const s = scoreMatch(baseOf(lower), q);
  if (s !== null) return s;
  const p = scoreMatch(lower, q);
  return p === null ? null : PATH_TIER + p;
}

export function rankFiles(files: string[], query: string, limit: number): string[] {
  if (!query.trim()) return files.slice(0, limit);
  const out: { f: string; s: number }[] = [];
  for (const f of files) {
    const s = scoreFile(f, query);
    if (s !== null) out.push({ f, s });
  }
  out.sort((a, b) => a.s - b.s || a.f.length - b.f.length || a.f.localeCompare(b.f));
  return out.slice(0, limit).map((x) => x.f);
}

// 高亮用: 先找连续出现, 否则取子序列的位置
export function matchIndices(value: string, query: string): number[] {
  const v = value.toLowerCase();
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const at = v.indexOf(q);
  if (at >= 0) return Array.from({ length: q.length }, (_, i) => at + i);
  const out: number[] = [];
  let qi = 0;
  for (let i = 0; i < v.length && qi < q.length; i++) if (v[i] === q[qi]) (out.push(i), qi++);
  return qi === q.length ? out : [];
}

// 全文搜索结果按文件分组, 保留探针给的顺序
export function groupMatches(matches: AgSearchMatch[]): { path: string; items: AgSearchMatch[] }[] {
  const map = new Map<string, AgSearchMatch[]>();
  for (const m of matches) {
    const list = map.get(m.path);
    if (list) list.push(m);
    else map.set(m.path, [m]);
  }
  return [...map].map(([path, items]) => ({ path, items }));
}
