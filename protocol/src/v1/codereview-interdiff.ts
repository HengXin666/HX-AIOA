// 过渡 diff (#2273 设计第 7 节): 比较 合并基..上轮 与 合并基..本轮 两份补丁, 只给两份之间变了的块; 按行内容比, 作者把主线合进来时两边都不在补丁里, 不会混进本轮改动
import type { CrFinding, CrFindingStatus, CrSide } from "./codereview";
import { crAnchorKey, crDiffFiles, type CrDiffFile, type CrHunk, type CrLine } from "./codereview-diff";
import { sha256Hex } from "./codereview-fp";
import { CR_STATUS_LABEL } from "./codereview-step";
import { crOurs } from "./codereview-text";
import type { VcsPrFile, VcsPrThread } from "./vcs-pr";

export type CrThreadNote = { author: string; body: string };
// 讨论串: 台账条目与它在托管方的回复 (第一条是我们的行评, 不重复给)
export type CrDiscussion = { track: string; path: string; line: number; side: CrSide; status: CrFindingStatus; first: number; title: string; notes: CrThreadNote[] };
export type CrInterdiff = { text: string; scope: string[]; files: string[] };

const SHA_SHOWN = 7;
const NUM_WIDTH = 5;
const NOTE_MAX = 400;
const HASH_LEN = 16;
const OURS = "评审";
export const CR_INTERDIFF_NONE = "本轮相对上轮没有改动 (补丁一样)";

const lineKey = (l: CrLine) => (l.kind === "del" ? `-${l.text}` : `+${l.text}`);
const changed = (l: CrLine) => l.kind !== "ctx";
const clip = (s: string) => ([...s].length > NOTE_MAX ? `${[...s].slice(0, NOTE_MAX).join("")} …` : s);
const clean = (s: string) => s.replace(/<!--[\s\S]*?-->/g, "").replace(/<sub>[\s\S]*?<\/sub>/g, "").replace(/\s+/g, " ").trim();

/** 上轮补丁里的增删行 (按内容计数), 本轮同样内容的增删行算旧的。 */
function bag(f: CrDiffFile | undefined): Map<string, number> {
  const out = new Map<string, number>();
  if (f?.body.kind !== "text") return out;
  for (const h of f.body.hunks) for (const l of h.lines) if (changed(l)) out.set(lineKey(l), (out.get(lineKey(l)) ?? 0) + 1);
  return out;
}

function take(b: Map<string, number>, k: string): boolean {
  const n = b.get(k) ?? 0;
  if (!n) return false;
  b.set(k, n - 1);
  return true;
}

const num = (l: CrLine) => (l.kind === "del" ? `-${l.oldLine}` : String(l.newLine)).padStart(NUM_WIDTH);
const anchorOf = (path: string, l: CrLine) => (l.kind === "del" ? crAnchorKey(path, "LEFT", l.oldLine) : crAnchorKey(path, "RIGHT", l.newLine));
const inHunk = (h: CrHunk, d: CrDiscussion) => (d.side === "LEFT" ? d.line >= h.oldStart && d.line < h.oldStart + Math.max(1, h.oldCount) : d.line >= h.newStart && d.line < h.newStart + Math.max(1, h.newCount));

function discussion(d: CrDiscussion): string[] {
  const head = `讨论 ${d.track} · 第 ${d.first} 轮 · ${CR_STATUS_LABEL[d.status]} · 锚在 ${d.side === "LEFT" ? "旧 " : ""}${d.line} 行`;
  return [head, `  评审: ${d.title}`, ...d.notes.map((n) => `  ${n.author === OURS ? OURS : `@${n.author}`}: ${clip(clean(n.body))}`)];
}

/** 一个文件的本轮改动块; 本轮新的增删行进 scope。 */
function fileBlock(head: CrDiffFile, prev: CrDiffFile | undefined, prevSha: string, talks: CrDiscussion[], scope: string[]): string[] {
  if (head.body.kind !== "text") return prev ? [] : [`文件 ${head.path} (二进制, 本轮新改)`];
  const old = bag(prev);
  const out: string[] = [];
  const used = new Set<CrDiscussion>();
  for (const h of head.body.hunks) {
    const marks = h.lines.map((l) => changed(l) && !take(old, lineKey(l)));
    if (!marks.some(Boolean)) continue;
    out.push(`@@ 本轮改动 (相对上轮 ${prevSha.slice(0, SHA_SHOWN)} 的补丁) 新 ${h.newStart}-${h.newStart + Math.max(0, h.newCount - 1)} 行 @@${h.section ? ` ${h.section}` : ""}`);
    h.lines.forEach((l, i) => {
      if (marks[i]) scope.push(anchorOf(head.path, l));
      out.push(`${num(l)} ${marks[i] ? (l.kind === "del" ? "-" : "+") : "|"} ${l.text}`);
    });
    for (const d of talks) if (!used.has(d) && inHunk(h, d)) (used.add(d), out.push(...discussion(d)));
  }
  const gone = [...old].flatMap(([k, n]) => (k.startsWith("+") ? Array(n).fill(k.slice(1)) : []));
  if (gone.length) out.push("@@ 被替换的上轮写法 @@", ...gone.map((t) => `${"上轮".padStart(NUM_WIDTH - 1)} - ${t}`));
  for (const d of talks) if (!used.has(d) && out.length) (used.add(d), out.push(...discussion(d)));
  return out.length ? [`文件 ${prev ? "修改" : "本轮新改"} ${head.path}`, ...out] : [];
}

/** 过渡 diff: prevFiles 是 合并基..上轮 的补丁, headFiles 是 合并基..本轮 的补丁; talks 是讨论串, 其中待重锚的单列在末尾。 */
export function renderTransitionalDiff(prevFiles: VcsPrFile[], headFiles: VcsPrFile[], prevSha: string, all: CrDiscussion[] = []): CrInterdiff {
  const talks = all.filter((d) => d.status !== "lost");
  const lost = all.filter((d) => d.status === "lost");
  const prev = new Map(crDiffFiles(prevFiles).map((f) => [f.path, f]));
  const scope: string[] = [];
  const out: string[] = [];
  const files: string[] = [];
  const seen = new Set<string>();
  for (const f of crDiffFiles(headFiles)) {
    seen.add(f.path);
    const p = prev.get(f.path) ?? (f.status === "renamed" ? prev.get(f.prev) : undefined);
    const raw = headFiles.find((x) => x.path === f.path);
    const rawPrev = prevFiles.find((x) => x.path === (p?.path ?? ""));
    if (p && raw?.patch !== undefined && raw.patch === rawPrev?.patch) continue;
    const block = fileBlock(f, p, prevSha, talks.filter((d) => d.path === f.path), scope);
    if (block.length) (out.length && out.push(""), out.push(...block), files.push(f.path));
  }
  for (const p of prev.keys()) if (!seen.has(p)) (out.length && out.push(""), out.push(`文件 ${p}: 上轮改过, 本轮已还原 (不在补丁里了)`), files.push(p));
  const rest = talks.filter((d) => !files.includes(d.path));
  if (rest.length) out.push("", "其他讨论 (所在块本轮没改)", ...rest.flatMap(discussion));
  if (lost.length) out.push("", "待重锚 (必须给新锚或关掉)", ...lost.flatMap((d) => [`  ${d.track} · ${d.path} ${d.side === "LEFT" ? "旧 " : ""}${d.line} 行 · ${d.title} · 锚定窗口在新提交里找不到`, ...discussion(d).slice(2)]));
  return { text: out.length ? out.join("\n") : CR_INTERDIFF_NONE, scope, files };
}

/** 每个文件补丁的哈希 (记进轮的 meta, 基线丢失时挑出变了的文件)。 */
export function crPatchHashes(files: readonly VcsPrFile[]): Record<string, string> {
  return Object.fromEntries(files.map((f) => [f.path, sha256Hex(`${f.status}\n${f.patch ?? ""}`).slice(0, HASH_LEN)]));
}

/** 基线丢失 (强推后上轮 head 读不到): 补丁哈希和上轮记的不一样的文件; 上轮没记哈希就是全部。 */
export function crChangedFiles(files: readonly VcsPrFile[], prev: Record<string, string> | undefined): VcsPrFile[] {
  if (!prev) return [...files];
  const now = crPatchHashes(files);
  return files.filter((f) => prev[f.path] !== now[f.path]);
}

export type CrTalks = { talks: CrDiscussion[]; fresh: string[]; seen: Record<string, number> };

/** 台账条目配上托管方的讨论串: 待核对的与有新回复的给讨论; fresh 是有别人新回复的跟踪号 (评论 id 比台账记的 seen 新, 且不是评审写的); seen 是每串最后一条评论 id。 */
export function crTalks(ledger: readonly CrFinding[], threads: readonly VcsPrThread[]): CrTalks {
  const talks: CrDiscussion[] = [];
  const fresh: string[] = [];
  const seen: Record<string, number> = {};
  for (const f of ledger) {
    if (f.status === "closed") continue;
    const t = threads.find((x) => (f.thread && x.id === f.thread) || (f.root > 0 && x.root === f.root));
    const rest = t ? t.comments.filter((c) => c.id !== t.root) : [];
    const last = Math.max(f.seen, f.root);
    const isNew = rest.some((c) => c.id > last && !crOurs(c.body));
    if (t) seen[f.track] = Math.max(f.seen, ...t.comments.map((c) => c.id));
    if (isNew) fresh.push(f.track);
    if (!isNew && f.status !== "open" && f.status !== "lost") continue;
    const notes = rest.map((c) => ({ author: crOurs(c.body) ? OURS : c.author, body: c.body }));
    talks.push({ track: f.track, path: f.path, line: f.line, side: f.side, status: f.status, first: f.first, title: f.title, notes });
  }
  return { talks, fresh, seen };
}
