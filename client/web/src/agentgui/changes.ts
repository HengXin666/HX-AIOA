// 改动面板的数据 (照 t3code DiffPanel / diffFileTree.logic): 统一 diff 切成文件, 某一轮工具调用的改动, 按目录分组的文件树, PR 预填
import { lineDiff, type Turn } from "./reduce";

// 与 HX-UI DiffView 的 DiffRow 同形, 可直接交给它画
export type Row = { kind: "ctx" | "add" | "del" | "hunk"; text: string; oldNo?: number; newNo?: number };
export type ChangeStatus = "A" | "M" | "D" | "R";
export type ChangeFile = { path: string; from?: string; status: ChangeStatus; rows: Row[]; add: number; del: number; binary?: boolean };

const CONTEXT = 3;
const LABEL_MAX = 40;
const EDIT_KINDS = new Set(["edit", "delete", "move"]);

function newFile(path: string, from?: string): ChangeFile {
  return { path, ...(from && from !== path ? { from, status: "R" as const } : { status: "M" as const }), rows: [], add: 0, del: 0 };
}

/** git diff 文本 -> 文件列表 (新增 / 删除 / 改名 / 二进制) */
export function patchFiles(diff: string): ChangeFile[] {
  const out: ChangeFile[] = [];
  let cur: ChangeFile | null = null;
  let inHunk = false;
  let o = 0;
  let n = 0;
  for (const line of diff.replace(/\r\n/g, "\n").split("\n")) {
    const head = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
    if (head) {
      cur = newFile(head[2] as string, head[1] as string);
      out.push(cur);
      inHunk = false;
      continue;
    }
    if (!cur) continue;
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(line);
    if (h) {
      inHunk = true;
      o = Number(h[1]);
      n = Number(h[2]);
      cur.rows.push({ kind: "hunk", text: line });
      continue;
    }
    if (!inHunk) {
      if (line.startsWith("new file mode")) cur.status = "A";
      else if (line.startsWith("deleted file mode")) cur.status = "D";
      else if (line.startsWith("Binary files")) cur.binary = true;
      continue;
    }
    if (line.startsWith("+")) {
      cur.add++;
      cur.rows.push({ kind: "add", text: line.slice(1), newNo: n++ });
    } else if (line.startsWith("-")) {
      cur.del++;
      cur.rows.push({ kind: "del", text: line.slice(1), oldNo: o++ });
    } else if (line.startsWith(" ")) cur.rows.push({ kind: "ctx", text: line.slice(1), oldNo: o++, newNo: n++ });
  }
  return out;
}

/** 绝对路径换成相对会话目录的 */
export function relPath(p: string, cwd?: string): string {
  if (!cwd) return p;
  const base = cwd.endsWith("/") ? cwd : `${cwd}/`;
  return p.startsWith(base) ? p.slice(base.length) : p;
}

// 一次编辑的 old / new 求差, 只留改动附近的上下文
function editRows(oldText: string, newText: string): Row[] {
  const lines = lineDiff(oldText, newText);
  const keep = lines.map((l, i) => lines.slice(Math.max(0, i - CONTEXT), i + CONTEXT + 1).some((x) => x.op !== " "));
  const rows: Row[] = [];
  let o = 1;
  let n = 1;
  let skipped = 0;
  lines.forEach((l, i) => {
    const row: Row = l.op === "+" ? { kind: "add", text: l.text, newNo: n++ } : l.op === "-" ? { kind: "del", text: l.text, oldNo: o++ } : { kind: "ctx", text: l.text, oldNo: o++, newNo: n++ };
    if (!keep[i]) return void skipped++;
    if (skipped) rows.push({ kind: "hunk", text: `… ${skipped} 行未改动` });
    skipped = 0;
    rows.push(row);
  });
  return rows;
}

/** 某一轮里 Agent 改过的文件: 用时间线里工具调用带的 diff (t3code 的 "第 n 轮" 范围); 同一文件多次编辑依次排 */
export function turnFiles(turn: Turn, cwd?: string): ChangeFile[] {
  const map = new Map<string, ChangeFile>();
  const get = (p: string) => {
    const path = relPath(p, cwd);
    let f = map.get(path);
    if (!f) map.set(path, (f = newFile(path)));
    return f;
  };
  for (const it of turn.items) {
    if (it.t !== "tool") continue;
    const diffs = it.tool.content.flatMap((c) => (c.type === "diff" ? [c] : []));
    for (const d of diffs) {
      const f = get(d.path);
      const fresh = f.rows.length === 0 && !d.oldText;
      const rows = editRows(d.oldText ?? "", d.newText);
      if (f.rows.length) f.rows.push({ kind: "hunk", text: "下一次修改" });
      f.rows.push(...rows);
      for (const r of rows) {
        if (r.kind === "add") f.add++;
        else if (r.kind === "del") f.del++;
      }
      if (fresh) f.status = "A";
    }
    // 没带 diff 的编辑 (只有位置) 也列出来
    if (EDIT_KINDS.has(it.tool.kind)) for (const l of it.tool.locations) get(l.path);
    if (it.tool.kind === "delete") for (const l of it.tool.locations) get(l.path).status = "D";
  }
  return [...map.values()];
}

export type TurnPick = { key: string; n: number; label: string; at?: number; files: number };

/** 有改动的轮, 新的在前; n 是第几轮 (从 1 起) */
export function turnsWithChanges(turns: Turn[], cwd?: string): TurnPick[] {
  const out: TurnPick[] = [];
  turns.forEach((t, i) => {
    const files = turnFiles(t, cwd).length;
    if (!files) return;
    const text = (t.user ?? []).map((b) => b.text ?? "").join(" ").trim().split("\n")[0] ?? "";
    out.push({ key: t.key, n: i + 1, label: text.length > LABEL_MAX ? `${text.slice(0, LABEL_MAX)}…` : text, at: t.end ?? t.start, files });
  });
  return out.reverse();
}

export type TreeNode = { kind: "dir"; name: string; path: string; children: TreeNode[]; files: number; add: number; del: number } | { kind: "file"; name: string; path: string; file: ChangeFile };
type Dir = Extract<TreeNode, { kind: "dir" }>;

const byName = (a: TreeNode, b: TreeNode) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "dir" ? -1 : 1);

/** 按目录分组的文件树, 目录带文件数与增删; 只有一个子目录的目录并成 a/b 一行 */
export function changeTree(files: ChangeFile[]): TreeNode[] {
  const root: Dir = { kind: "dir", name: "", path: "", children: [], files: 0, add: 0, del: 0 };
  for (const f of files) {
    const parts = f.path.split("/");
    let dir = root;
    const chain: Dir[] = [root];
    parts.slice(0, -1).forEach((seg, i) => {
      const path = parts.slice(0, i + 1).join("/");
      let next = dir.children.find((c): c is Dir => c.kind === "dir" && c.path === path);
      if (!next) dir.children.push((next = { kind: "dir", name: seg, path, children: [], files: 0, add: 0, del: 0 }));
      dir = next;
      chain.push(dir);
    });
    dir.children.push({ kind: "file", name: parts[parts.length - 1] as string, path: f.path, file: f });
    for (const d of chain) {
      d.files++;
      d.add += f.add;
      d.del += f.del;
    }
  }
  const tidy = (d: Dir): TreeNode[] =>
    d.children
      .map((c) => {
        if (c.kind === "file") return c;
        let x = c;
        while (x.children.length === 1 && x.children[0]?.kind === "dir") {
          const only = x.children[0];
          x = { ...only, name: `${x.name}/${only.name}` };
        }
        return { ...x, children: tidy(x) };
      })
      .sort(byName);
  return tidy(root);
}

/** 树里全部目录路径 (默认都展开) */
export function treeDirs(nodes: TreeNode[]): string[] {
  return nodes.flatMap((n) => (n.kind === "dir" ? [n.path, ...treeDirs(n.children)] : []));
}

/** 建 PR 预填: 只有一个提交用它的标题, 否则用会话标题; 说明列出基分支以来的提交 */
export function prDraft(commits: { sha: string; subject: string }[], sessionTitle?: string): { title: string; body: string } {
  const title = commits.length === 1 ? (commits[0]?.subject ?? "") : sessionTitle?.trim() || commits[0]?.subject || "";
  const body = commits.length ? `## 改动\n\n${commits.map((c) => `- ${c.subject} (${c.sha})`).join("\n")}\n` : "";
  return { title, body };
}

/** 文件合计 */
export function totals(files: ChangeFile[]): { add: number; del: number } {
  return files.reduce((s, f) => ({ add: s.add + f.add, del: s.del + f.del }), { add: 0, del: 0 });
}
