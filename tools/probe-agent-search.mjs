// hx fs/files 与 fs/search: 文件模糊搜索的候选列表, 工作区全文搜索 (对齐 t3code 的 ProjectFilePicker / ProjectContentSearch)
// 都限定在会话 cwd 下: 列文件优先 git ls-files (尊重 .gitignore), 搜内容优先 rg --json, 没有再退回 git grep
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { SKIP_DIRS } from "./probe-agent-const.mjs";

const UTF8 = "utf8";
const GIT = "git";
const RG = "rg";
const NUL = "\0";
// 文件列表上限, 超出标 truncated; 不走 git 时按层遍历的目录数上限
export const FILES_MAX = 20_000;
const WALK_DIRS_MAX = 5_000;
const LIST_TIMEOUT_MS = 10_000;
const LIST_BUF = 64 * 1024 * 1024;
// 全文搜索: 总匹配上限, 单文件上限, 时限, 预览行长度
export const SEARCH_MAX = 200;
const PER_FILE_MAX = 100;
export const SEARCH_TIMEOUT_MS = 2_000;
const PREVIEW_MAX = 512;
const QUERY_MAX = 200;
const OUT_MAX = 8 * 1024 * 1024;
// git 输出路径不转义, 中文名原样
const GIT_CFG = ["-c", "core.quotePath=false"];

function listGit(cwd) {
  return new Promise((resolve) => {
    execFile(GIT, [...GIT_CFG, "ls-files", "-co", "--exclude-standard", "-z"], { cwd, maxBuffer: LIST_BUF, timeout: LIST_TIMEOUT_MS, encoding: UTF8 }, (err, out) => {
      if (err) return resolve(null);
      resolve(out.split(NUL).filter(Boolean));
    });
  });
}

// 不是 git 仓库: 按层遍历, 跳过 SKIP_DIRS 与符号链接目录
function walk(cwd) {
  const files = [];
  const queue = [""];
  let dirs = 0;
  while (queue.length && files.length <= FILES_MAX && dirs < WALK_DIRS_MAX) {
    const rel = queue.shift();
    dirs++;
    let list;
    try {
      list = fs.readdirSync(path.join(cwd, rel), { withFileTypes: true });
    } catch {
      continue;
    }
    list.sort((a, b) => a.name.localeCompare(b.name));
    for (const d of list) {
      const p = rel ? `${rel}/${d.name}` : d.name;
      if (d.isDirectory()) {
        if (!SKIP_DIRS.has(d.name)) queue.push(p);
      } else if (d.isFile() || d.isSymbolicLink()) files.push(p);
    }
  }
  return { files, truncated: files.length > FILES_MAX || queue.length > 0 };
}

// hx fs/files { sid }: cwd 下全部文件的相对路径 (去掉 .gitignore 忽略的), 网页端做模糊排序
export async function fsFiles(cwd) {
  const viaGit = await listGit(cwd);
  if (viaGit) {
    // -co 会把已删除但还在索引里的也列出, 与未跟踪的去重
    const files = [...new Set(viaGit)].filter((f) => !f.split("/").some((s) => SKIP_DIRS.has(s)));
    return { files: files.slice(0, FILES_MAX), truncated: files.length > FILES_MAX, source: GIT };
  }
  const w = walk(cwd);
  return { files: w.files.slice(0, FILES_MAX), truncated: w.truncated, source: "walk" };
}

function checkQuery(p) {
  const q = String(p.q ?? "");
  if (!q.trim()) throw new Error("搜索内容不能为空");
  if (q.length > QUERY_MAX) throw new Error(`搜索内容最长 ${QUERY_MAX} 字`);
  return { q, regex: p.regex === true, cs: p.case === true, word: p.word === true };
}

const preview = (t) => t.replace(/\r?\n$/, "").slice(0, PREVIEW_MAX);
// rg 给的是字节偏移, 换成字符列 (从 1 起)
const charCol = (text, byte) => Buffer.from(text, UTF8).subarray(0, byte).toString(UTF8).length + 1;

// 跑一个搜索进程, 按行交给 onLine; 够数或超时就杀掉, 返回退出码与 stderr
function stream(cmd, args, cwd, onLine) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(cmd, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    } catch (e) {
      return resolve({ missing: true, err: e.message });
    }
    let buf = "";
    let err = "";
    let size = 0;
    let stopped = false;
    let timedOut = false;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      child.kill();
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, SEARCH_TIMEOUT_MS);
    child.stdout.setEncoding(UTF8);
    child.stdout.on("data", (chunk) => {
      if (stopped) return;
      size += chunk.length;
      buf += chunk;
      let i;
      while (!stopped && (i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (onLine(line) === false) stop();
      }
      if (size > OUT_MAX) stop();
    });
    child.stderr.setEncoding(UTF8);
    child.stderr.on("data", (c) => (err += c));
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ missing: e.code === "ENOENT", err: e.message });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (!stopped && buf) onLine(buf);
      resolve({ code, err: err.trim(), stopped, timedOut });
    });
  });
}

// 收集结果: 总数到顶就停; 单文件到顶的跳过并记下 (结果因此不全)
function collector() {
  const matches = [];
  const per = new Map();
  const st = { matches, over: false };
  st.add = (m) => {
    if (matches.length >= SEARCH_MAX) {
      st.over = true;
      return false;
    }
    const n = (per.get(m.path) ?? 0) + 1;
    per.set(m.path, n);
    if (n > PER_FILE_MAX) st.over = true;
    else matches.push(m);
  };
  return st;
}

function rgArgs({ q, regex, cs, word }) {
  return ["--json", "--hidden", "--glob", "!.git", "--max-count", String(PER_FILE_MAX + 1), cs ? "-s" : "-i", ...(regex ? [] : ["-F"]), ...(word ? ["-w"] : []), "-e", q, "."];
}

function gitArgs({ q, regex, cs, word }, noIndex) {
  return [...GIT_CFG, "-c", "grep.fullName=false", "grep", noIndex ? "--no-index" : "--untracked", "--exclude-standard", "--no-color", "-I", "-n", "-z", "--column", ...(cs ? [] : ["-i"]), ...(word ? ["-w"] : []), regex ? "-E" : "-F", "-e", q];
}

async function searchRg(cwd, opt) {
  const c = collector();
  const r = await stream(RG, rgArgs(opt), cwd, (line) => {
    let j;
    try {
      j = JSON.parse(line);
    } catch {
      return;
    }
    if (j.type !== "match") return;
    const d = j.data;
    const file = d.path?.text;
    const text = d.lines?.text;
    if (typeof file !== "string" || typeof text !== "string") return;
    const at = d.submatches?.[0]?.start ?? 0;
    return c.add({ path: file.replace(/^\.\//, ""), line: d.line_number, col: charCol(text, at), text: preview(text) });
  });
  if (r.missing) return null;
  // rg: 0 有匹配, 1 没有, 2 出错 (如正则写错)
  if (!r.stopped && r.code === 2 && c.matches.length === 0) throw new Error(r.err.split("\n").find((l) => l.trim()) || "搜索失败");
  return { matches: c.matches, truncated: c.over || r.timedOut, timedOut: r.timedOut || undefined, engine: RG };
}

// 不在仓库里时 git grep 要加 --no-index (git 的报错会随系统语言变, 不靠报错判断)
function inRepo(cwd) {
  return new Promise((resolve) => execFile(GIT, ["rev-parse", "--is-inside-work-tree"], { cwd, timeout: SEARCH_TIMEOUT_MS }, (err, out) => resolve(!err && String(out).trim() === "true")));
}

async function searchGit(cwd, opt) {
  const noIndex = !(await inRepo(cwd));
  const c = collector();
  const r = await stream(GIT, gitArgs(opt, noIndex), cwd, (line) => {
    const [file, ln, col, ...rest] = line.split(NUL);
    if (!file || !ln) return;
    const text = rest.join(NUL);
    // git 的 --column 也是字节列
    return c.add({ path: file, line: Number(ln), col: charCol(text, (Number(col) || 1) - 1), text: preview(text) });
  });
  if (r.missing) throw new Error("本机没有 rg 也没有 git, 不能搜索");
  if (!r.stopped && r.code > 1 && c.matches.length === 0) throw new Error(r.err.split("\n").find((l) => l.trim()) || "搜索失败");
  return { matches: c.matches, truncated: c.over || r.timedOut, timedOut: r.timedOut || undefined, engine: GIT };
}

// hx fs/search { sid, q, regex?, case?, word? }: 全文搜索, 最多 SEARCH_MAX 条, SEARCH_TIMEOUT_MS 内返回
// 环境变量 AIOA_SEARCH_ENGINE=git 可强制走 git grep (测试用)
export async function fsSearch(cwd, p = {}) {
  const opt = checkQuery(p);
  const r = process.env.AIOA_SEARCH_ENGINE === GIT ? null : await searchRg(cwd, opt);
  const out = r ?? (await searchGit(cwd, opt));
  if (!out.timedOut) delete out.timedOut;
  return out;
}
