// 代码评审行号 diff (#2273 S2): 解析 GitHub unified diff, 渲染成每行带新文件行号的文本与锚点表
import type { CrSide } from "./codereview";
import type { VcsPrFile } from "./vcs-pr";

export type CrFileStatus = "added" | "modified" | "deleted" | "renamed";

export type CrLine = { kind: "add"; newLine: number; text: string } | { kind: "ctx"; newLine: number; oldLine: number; text: string } | { kind: "del"; oldLine: number; text: string };

export type CrHunk = {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  section: string;
  lines: CrLine[];
  oldNoEol: boolean;
  newNoEol: boolean;
};

export type CrFileBody = { kind: "text"; hunks: CrHunk[] } | { kind: "binary" };

export type CrDiffFile =
  | { status: "added" | "modified" | "deleted"; path: string; body: CrFileBody; added: number; removed: number }
  | { status: "renamed"; path: string; prev: string; body: CrFileBody; added: number; removed: number };

export type CrAnchor = { path: string; side: CrSide; line: number; kind: CrLine["kind"]; hunk: number; text: string };

export type CrFileShown = "full" | "binary" | "summarized";
export type CrRenderedFile = { path: string; prev?: string; status: CrFileStatus; added: number; removed: number; shown: CrFileShown };

export type CrNumberedDiff = { text: string; anchors: CrAnchor[]; files: CrRenderedFile[] };

export const CR_DIFF_FILE_MAX_LINES = 1200;
export const CR_DIFF_HEADS: Record<CrFileStatus, string> = { added: "Adding", modified: "Modifying", deleted: "Deleting", renamed: "Renaming" };
export const CR_DIFF_RENAME_ARROW = " → ";
export const CR_DIFF_NOTE_BINARY = "(二进制文件, 不展示内容)";
export const CR_DIFF_NOTE_NO_EOL = "\\ 文件末尾没有换行";
export const crDiffNoteHuge = (lines: number) => `(改动过大, 共 ${lines} 行, 不展开; 需要时读文件原文, 这个文件不能挂行评)`;

const NUM_WIDTH_MIN = 4;
const MARK: Record<CrLine["kind"], string> = { add: "+", ctx: "|", del: "-" };
const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@ ?(.*)$/;
const GIT_HEAD = "diff --git ";

function unquote(raw: string): string {
  if (!raw.startsWith('"')) return raw;
  const bytes: number[] = [];
  const esc: Record<string, number> = { n: 10, t: 9, r: 13, '"': 34, "\\": 92, a: 7, b: 8, f: 12, v: 11 };
  const body = raw.slice(1, raw.endsWith('"') ? -1 : undefined);
  for (let i = 0; i < body.length; i++) {
    const c = body[i]!;
    if (c !== "\\") {
      for (const b of new TextEncoder().encode(c)) bytes.push(b);
      continue;
    }
    const oct = /^[0-7]{3}/.exec(body.slice(i + 1));
    if (oct) {
      bytes.push(parseInt(oct[0], 8));
      i += 3;
    } else {
      bytes.push(esc[body[i + 1] ?? ""] ?? 92);
      i += 1;
    }
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

function stripSide(p: string): string | null {
  const s = unquote(p.replace(/\t.*$/, ""));
  if (s === "/dev/null") return null;
  return s.startsWith("a/") || s.startsWith("b/") ? s.slice(2) : s;
}

function gitHeadPaths(line: string): [string, string] {
  const rest = line.slice(GIT_HEAD.length);
  const q = /^("(?:[^"\\]|\\.)*"|\S+) ("(?:[^"\\]|\\.)*"|\S+)$/.exec(rest);
  if (q && rest.includes('"')) return [stripSide(q[1]!) ?? "", stripSide(q[2]!) ?? ""];
  const half = (rest.length - 1) / 2;
  if (Number.isInteger(half) && rest.slice(2, half) === rest.slice(half + 3)) return [rest.slice(2, half), rest.slice(half + 3)];
  const cut = rest.indexOf(" b/");
  return [rest.slice(2, cut), rest.slice(cut + 3)];
}

type Draft = { oldPath: string; newPath: string; from?: string | null; to?: string | null; renameFrom?: string; renameTo?: string; isNew: boolean; isDel: boolean; binary: boolean; hunks: CrHunk[] };

function finish(d: Draft): CrDiffFile {
  const oldPath = d.renameFrom ?? d.from ?? d.oldPath;
  const newPath = d.renameTo ?? d.to ?? d.newPath;
  const body: CrFileBody = d.binary ? { kind: "binary" } : { kind: "text", hunks: d.hunks };
  const all = d.hunks.flatMap((h) => h.lines);
  const counts = { body, added: all.filter((l) => l.kind === "add").length, removed: all.filter((l) => l.kind === "del").length };
  if (d.isNew || d.from === null) return { status: "added", path: newPath, ...counts };
  if (d.isDel || d.to === null) return { status: "deleted", path: oldPath, ...counts };
  if (oldPath !== newPath) return { status: "renamed", path: newPath, prev: oldPath, ...counts };
  return { status: "modified", path: newPath, ...counts };
}

function readHunk(lines: string[], at: number, m: RegExpExecArray): [CrHunk, number] {
  const h: CrHunk = { oldStart: Number(m[1]), oldCount: m[2] === undefined ? 1 : Number(m[2]), newStart: Number(m[3]), newCount: m[4] === undefined ? 1 : Number(m[4]), section: m[5] ?? "", lines: [], oldNoEol: false, newNoEol: false };
  let oldLeft = h.oldCount;
  let newLeft = h.newCount;
  let oldLine = h.oldStart;
  let newLine = h.newStart;
  let i = at;
  while (i < lines.length) {
    const raw = lines[i]!;
    const c = raw[0];
    if (c === "\\") {
      const last = h.lines[h.lines.length - 1];
      if (last?.kind !== "add") h.oldNoEol = true;
      if (last?.kind !== "del") h.newNoEol = true;
      i++;
      continue;
    }
    if (oldLeft <= 0 && newLeft <= 0) break;
    const text = raw.slice(1).replace(/\r$/, "");
    if (c === "+" && newLeft > 0) {
      h.lines.push({ kind: "add", newLine: newLine++, text });
      newLeft--;
    } else if (c === "-" && oldLeft > 0) {
      h.lines.push({ kind: "del", oldLine: oldLine++, text });
      oldLeft--;
    } else if ((c === " " || raw === "") && oldLeft > 0 && newLeft > 0) {
      h.lines.push({ kind: "ctx", newLine: newLine++, oldLine: oldLine++, text });
      oldLeft--;
      newLeft--;
    } else break;
    i++;
  }
  return [h, i];
}

export function parseUnifiedDiff(diff: string): CrDiffFile[] {
  const lines = diff.split("\n");
  const out: CrDiffFile[] = [];
  let d: Draft | null = null;
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (line.startsWith(GIT_HEAD)) {
      if (d) out.push(finish(d));
      const [oldPath, newPath] = gitHeadPaths(line);
      d = { oldPath, newPath, isNew: false, isDel: false, binary: false, hunks: [] };
      i++;
      continue;
    }
    if (!d) {
      i++;
      continue;
    }
    const m = HUNK_RE.exec(line);
    if (m) {
      const [h, next] = readHunk(lines, i + 1, m);
      d.hunks.push(h);
      i = next;
      continue;
    }
    if (line.startsWith("new file mode")) d.isNew = true;
    else if (line.startsWith("deleted file mode")) d.isDel = true;
    else if (line.startsWith("rename from ")) d.renameFrom = unquote(line.slice(12));
    else if (line.startsWith("rename to ")) d.renameTo = unquote(line.slice(10));
    else if (line.startsWith("--- ")) d.from = stripSide(line.slice(4));
    else if (line.startsWith("+++ ")) d.to = stripSide(line.slice(4));
    else if (line.startsWith("Binary files ") || line === "GIT binary patch") d.binary = true;
    i++;
  }
  if (d) out.push(finish(d));
  return out;
}

function hunksOf(patch: string): CrHunk[] {
  const lines = patch.split("\n");
  const hunks: CrHunk[] = [];
  let i = 0;
  while (i < lines.length) {
    const m = HUNK_RE.exec(lines[i]!);
    if (!m) {
      i++;
      continue;
    }
    const [h, next] = readHunk(lines, i + 1, m);
    hunks.push(h);
    i = next;
  }
  return hunks;
}

/** 托管方按文件给的补丁 (vcs.pr.read 的 files) 换成 CrDiffFile; 没有补丁且有增删的 (过大) 只留计数, 都为 0 的当二进制。 */
export function crDiffFiles(files: VcsPrFile[]): CrDiffFile[] {
  return files.map((f) => {
    const binary = f.patch === undefined && f.added + f.removed === 0;
    const d = finish({ oldPath: f.prev ?? f.path, newPath: f.path, isNew: f.status === "added", isDel: f.status === "deleted", binary, hunks: f.patch === undefined ? [] : hunksOf(f.patch) });
    return f.patch === undefined ? { ...d, added: f.added, removed: f.removed } : d;
  });
}

function head(f: CrDiffFile): string {
  const name = f.status === "renamed" ? `${f.prev}${CR_DIFF_RENAME_ARROW}${f.path}` : f.path;
  const counts = f.added || f.removed ? ` (+${f.added} -${f.removed})` : "";
  return `${CR_DIFF_HEADS[f.status]} ${name}${counts}`;
}

function span(start: number, count: number): string {
  return count <= 1 ? `${start}` : `${start}-${start + count - 1}`;
}

function hunkHead(h: CrHunk): string {
  const parts = [h.newCount > 0 ? `新 ${span(h.newStart, h.newCount)}` : "", h.oldCount > 0 ? `旧 ${span(h.oldStart, h.oldCount)}` : ""].filter(Boolean);
  return `@@ ${parts.join(" · ")} @@${h.section ? ` ${h.section}` : ""}`;
}

function renderHunks(path: string, hunks: CrHunk[], out: string[], anchors: CrAnchor[]): void {
  const maxNew = Math.max(0, ...hunks.map((h) => h.newStart + h.newCount - 1));
  const w = Math.max(NUM_WIDTH_MIN, String(maxNew).length);
  const blank = " ".repeat(w);
  hunks.forEach((h, hunk) => {
    out.push(hunkHead(h));
    const lastOld = lastIndex(h.lines, (l) => l.kind !== "add");
    const lastNew = lastIndex(h.lines, (l) => l.kind !== "del");
    h.lines.forEach((l, k) => {
      const num = l.kind === "del" ? ".".repeat(w) : String(l.newLine).padStart(w);
      out.push(`${num} ${MARK[l.kind]} ${l.text}`);
      anchors.push(l.kind === "del" ? { path, side: "LEFT", line: l.oldLine, kind: l.kind, hunk, text: l.text } : { path, side: "RIGHT", line: l.newLine, kind: l.kind, hunk, text: l.text });
      if ((h.oldNoEol && k === lastOld) || (h.newNoEol && k === lastNew)) out.push(`${blank}   ${CR_DIFF_NOTE_NO_EOL}`);
    });
  });
}

function lastIndex<T>(xs: T[], ok: (x: T) => boolean): number {
  for (let i = xs.length - 1; i >= 0; i--) if (ok(xs[i]!)) return i;
  return -1;
}

export function renderNumberedDiff(files: CrDiffFile[]): CrNumberedDiff {
  const out: string[] = [];
  const anchors: CrAnchor[] = [];
  const rendered: CrRenderedFile[] = [];
  for (const f of files) {
    if (out.length) out.push("");
    out.push(head(f));
    let shown: CrFileShown = "full";
    if (f.body.kind === "binary") {
      shown = "binary";
      out.push(CR_DIFF_NOTE_BINARY);
    } else {
      const size = f.body.hunks.reduce((n, h) => n + h.lines.length, 0);
      // 托管方嫌大没给补丁的 (没有块却有增删) 同样只给摘要
      if (size > CR_DIFF_FILE_MAX_LINES || (!f.body.hunks.length && f.added + f.removed > 0)) {
        shown = "summarized";
        out.push(crDiffNoteHuge(size || f.added + f.removed));
      } else renderHunks(f.path, f.body.hunks, out, anchors);
    }
    rendered.push({ path: f.path, ...(f.status === "renamed" ? { prev: f.prev } : {}), status: f.status, added: f.added, removed: f.removed, shown });
  }
  return { text: out.join("\n"), anchors, files: rendered };
}

export const crAnchorKey = (path: string, side: CrSide, line: number) => `${side}:${line}:${path}`;
