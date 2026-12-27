// 巡检尺子的只读仓库视图: 列文件, 读文件, 去注释 (保留换行, 行号不漂), 按行找命中
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

const SKIP_DIRS = new Set(["node_modules", "dist", "build", ".gradle", ".git", ".hark", ".wrangler", ".turbo", "coverage"]);
// 测试, 自测, 假数据, 界面对照台: 不算产品代码
export const TEST_FILE = /(\/test\/|\/tests\/|\/androidTest\/|\/desktopTest\/|\.test\.|\.spec\.|\.check\.ts$|[-.]mock\.|\/mock\/|pvmock|\.harness\.|Test\.kt$)/;
export const SRC_EXT = /\.(ts|tsx|mts|cts|js|mjs|cjs)$/;
// 生成物: 是别处的副本, 不算产品代码, 也不算行数
export const GENERATED = /\.gen\.|\/generated\/|server\/src\/prompts\/defaults\.ts$|prompts-default\.mjs$|plugin-l2a-private\.ts$|pnpm-lock|\.min\./;

function walk(root, dir, out) {
  for (const name of readdirSync(join(root, dir))) {
    if (SKIP_DIRS.has(name)) continue;
    const rel = dir ? `${dir}/${name}` : name;
    let st;
    try {
      st = statSync(join(root, rel));
    } catch {
      continue;
    }
    if (st.isDirectory()) walk(root, rel, out);
    else out.push(rel);
  }
  return out;
}

export class Repo {
  constructor(root, files = null) {
    this.root = root;
    this.cache = new Map();
    this.notes = [];
    this.listing = files ? "内存" : "";
    this.all = files ? [...files.keys()].sort() : this.list();
    this.mem = files;
  }

  list() {
    try {
      const out = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd: this.root, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "ignore"] });
      const files = out.split("\n").filter((f) => f && existsSync(join(this.root, f)));
      if (files.length) {
        this.listing = "git ls-files";
        return files.filter((f) => !f.split("/").some((p) => SKIP_DIRS.has(p))).sort();
      }
    } catch {}
    this.listing = "遍历目录";
    return walk(this.root, "", []).map((f) => f.split(sep).join("/")).sort();
  }

  has(f) {
    return this.mem ? this.mem.has(f) : existsSync(join(this.root, f));
  }

  read(f) {
    if (this.cache.has(f)) return this.cache.get(f);
    let t = "";
    try {
      t = this.mem ? (this.mem.get(f) ?? "") : readFileSync(join(this.root, f), "utf8");
    } catch {}
    this.cache.set(f, t);
    return t;
  }

  /** 前缀与扩展名过滤; prod 为真时去掉测试, 假数据与生成物。 */
  files(prefixes, ext = SRC_EXT, prod = true) {
    const pre = [].concat(prefixes);
    return this.all.filter((f) => pre.some((p) => f.startsWith(p)) && ext.test(f) && !(prod && (TEST_FILE.test(f) || GENERATED.test(f))));
  }

  code(f) {
    const key = `\u0000code:${f}`;
    if (!this.cache.has(key)) this.cache.set(key, blankComments(this.read(f), f.endsWith(".kt")));
    return this.cache.get(key);
  }

  /** 去注释后逐行找 re, 每个文件:行 记一次; keep(line, file, i) 可再筛。 */
  grep(files, re, keep = () => true) {
    const items = [];
    for (const f of files) {
      const lines = this.code(f).split("\n");
      lines.forEach((ln, i) => {
        re.lastIndex = 0;
        if (re.test(ln) && keep(ln, f, i, lines)) items.push({ file: f, line: i + 1, text: ln.trim() });
      });
    }
    return items;
  }
}

export const loc = (h) => `${h.file}:${h.line}`;
export const rel = (root, p) => relative(root, p).split(sep).join("/");

/** 注释换成空格, 换行留着, 行号才不漂; 字符串与正则字面量原样 (kotlin: 无正则字面量, 有三引号串)。 */
export function blankComments(src, kotlin = false) {
  const out = src.split("");
  const n = src.length;
  const blank = (a, b) => {
    for (let k = a; k < b && k < n; k++) if (out[k] !== "\n") out[k] = " ";
  };
  let i = 0;
  let prev = "";
  const stack = [];
  const skipQuote = (j, q) => {
    for (j++; j < n && src[j] !== q && src[j] !== "\n"; j += src[j] === "\\" ? 2 : 1);
    return j + 1;
  };
  const skipRegex = (j) => {
    let cls = false;
    for (j++; j < n && src[j] !== "\n"; j++) {
      if (src[j] === "\\") j++;
      else if (src[j] === "[") cls = true;
      else if (src[j] === "]") cls = false;
      else if (src[j] === "/" && !cls) break;
    }
    for (j++; j < n && /[a-z]/i.test(src[j]); j++);
    return j;
  };
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (stack.length && stack[stack.length - 1] === "tmpl") {
      if (c === "\\") i += 2;
      else if (c === "`") {
        stack.pop();
        i++;
        prev = "a";
      } else if (c === "$" && d === "{") {
        stack.push("expr");
        i += 2;
        prev = "(";
      } else i++;
      continue;
    }
    if (c === "/" && d === "/") {
      const e = src.indexOf("\n", i);
      const end = e < 0 ? n : e;
      blank(i, end);
      i = end;
      continue;
    }
    if (c === "/" && d === "*") {
      const e = src.indexOf("*/", i + 2);
      const end = e < 0 ? n : e + 2;
      blank(i, end);
      i = end;
      continue;
    }
    if (kotlin && c === '"' && src.startsWith('"""', i)) {
      const e = src.indexOf('"""', i + 3);
      i = e < 0 ? n : e + 3;
      prev = "a";
      continue;
    }
    if (c === '"' || c === "'") {
      i = skipQuote(i, c);
      prev = "a";
      continue;
    }
    if (!kotlin && c === "`") {
      stack.push("tmpl");
      i++;
      continue;
    }
    if (!kotlin && c === "/" && (prev === "" || /[(,=:[!&|?{};+\-*%<>~^]/.test(prev))) {
      i = skipRegex(i);
      prev = "a";
      continue;
    }
    if (!kotlin && stack.length) {
      if (c === "{") stack.push("brace");
      else if (c === "}") {
        stack.pop();
        i++;
        prev = "a";
        continue;
      }
    }
    if (!/\s/.test(c)) prev = /[\w$)\]]/.test(c) ? "a" : c;
    i++;
  }
  return out.join("");
}

/** 从 start 处的 "{" 起, 找到配对的 "}" (去过注释的源码), 返回块内文字。 */
export function blockAfter(src, marker) {
  const at = src.indexOf(marker);
  if (at < 0) return null;
  const open = src.indexOf("{", at + marker.length - 1);
  if (open < 0) return null;
  let depth = 0;
  for (let k = open; k < src.length; k++) {
    const q = src[k];
    if (q === '"' || q === "'" || q === "`") {
      for (k++; k < src.length && src[k] !== q; k += src[k] === "\\" ? 2 : 1);
      continue;
    }
    if (q === "{") depth++;
    else if (src[k] === "}" && !--depth) return { text: src.slice(open + 1, k), line: src.slice(0, open).split("\n").length };
  }
  return null;
}

/** 安全地算数字常量表达式 (60_000, 5 * MIN); names 给已知常量。 */
export function evalNum(expr, names = {}) {
  if (expr == null) return null;
  let e = String(expr).trim().replace(/\bas const\b/, "");
  e = e.replace(/(?<![\w$])[A-Za-z_$][\w$.]*/g, (w) => {
    const k = w.split(".").pop();
    return k in names && names[k] != null ? `(${names[k]})` : "\u0001";
  });
  if (e.includes("\u0001") || !/^[\d_.\s*+\-/()]+$/.test(e)) return null;
  try {
    const v = Function(`"use strict"; return (${e.replace(/(\d)_(\d)/g, "$1$2")});`)();
    return Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

/** 一组文件里 const NAME = <数字表达式> 的值表 (多轮解析互相引用的)。 */
export function numConsts(repo, files) {
  const raw = {};
  const re = /(?:^|\n)\s*(?:export\s+)?(?:const|(?:private\s+)?const\s+val|val)\s+([A-Za-z_]\w*)\s*(?::\s*[\w<>]+)?\s*=\s*([^;\n]+)/g;
  for (const f of files) for (const m of repo.code(f).matchAll(re)) if (!(m[1] in raw)) raw[m[1]] = m[2].replace(/L\b/g, "");
  const val = {};
  for (let r = 0; r < 5; r++) for (const [k, e] of Object.entries(raw)) if (val[k] == null) val[k] = evalNum(e, val);
  return val;
}
