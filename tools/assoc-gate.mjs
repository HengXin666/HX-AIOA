#!/usr/bin/env node
// 关联面门禁 (#1780, 规范 docs/process/assoc-review.md): 新架构上了旧功能没跟, 关联的东西不该靠主人去查。
// 按规则表 tools/assoc-rules.json 从这个 PR 改了的文件算出关联面候选 (规则命中, 同类特化入口两端只动了一边), PR 正文 "## 关联面" 要逐条表态:
//   - <候选 id>: 已跟 (可接一句跟在哪)
//   - <候选 id>: 不跟, 理由: <为什么不用跟>
// 表态不齐不准合 (CI 必需检查 assoc-gate)。静态扫只扫得出规则表里写得出来的关联, 语义关联靠表态与评审的 "关联面一问"。
//   node tools/assoc-gate.mjs --list [--base <ref>]                 列出本分支相对 base 的候选与可粘贴的 ## 关联面 段
//   node tools/assoc-gate.mjs --base <ref> --body-file <PR 正文>      核对 (本地)
//   node tools/assoc-gate.mjs --event                               CI: 读 GITHUB_EVENT_PATH 的 PR 正文与 base, 核对
//   node tools/assoc-gate.mjs --self-test                           规则自测, 并核对规则表里每条正则都还对得上仓库里的文件
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const RULES_FILE = "tools/assoc-rules.json";
export const SECTION = "## 关联面";
const DONE = /^已跟/;
const SKIP = /^不跟\s*[,，]\s*理由\s*[:：]\s*\S/;
const LINE = /^\s*[-*]\s*`?([a-z][\w-]*)`?\s*[:：]\s*(.+?)\s*$/;

const loadRules = (root = ".") => JSON.parse(readFileSync(join(root, RULES_FILE), "utf8"));
const re = (list) => list.map((s) => new RegExp(s));
const hits = (files, pats) => files.filter((f) => re(pats).some((r) => r.test(f)));

/** 关联面候选: [{ id, why, then }]; read(file) 取改后的文件正文 (规则带 match 时用)。 */
export function candidates(files, rules, read = () => "") {
  const out = [];
  for (const r of rules.rules ?? []) {
    const got = hits(files, r.when);
    const ok = r.match ? got.filter((f) => new RegExp(r.match).test(read(f))) : got;
    if (ok.length) out.push({ id: r.id, why: r.why, then: r.then, by: ok });
  }
  for (const p of rules.pairs ?? []) {
    const web = hits(files, p.web);
    const android = hits(files, p.android);
    if (!web.length === !android.length) continue;
    const side = web.length ? "安卓" : "Web";
    out.push({ id: p.id, why: `同类特化入口两端成对 (${p.title}): 只动了 ${web.length ? "Web" : "安卓"}, ${side}那边要跟或说明不用跟`, then: (web.length ? p.android : p.web).map((s) => s.replace(/^\^|\$$/g, "").replace(/\\\./g, ".")), by: [...web, ...android] });
  }
  return out;
}

/** PR 正文 ## 关联面 段里的表态: id -> 原话。 */
export function statements(body) {
  const text = (body ?? "").replace(/\r\n/g, "\n");
  const at = text.split("\n").findIndex((l) => l.trim() === SECTION);
  if (at < 0) return null;
  const out = new Map();
  for (const l of text.split("\n").slice(at + 1)) {
    if (/^##\s/.test(l)) break;
    const m = l.match(LINE);
    if (m) out.set(m[1], m[2]);
  }
  return out;
}

/** 核对: 每个候选都要有 已跟 或 不跟+理由; 返回出错的几句 (空 = 通过)。 */
export function verify(cands, body) {
  if (!cands.length) return [];
  const said = statements(body);
  if (!said) return [`PR 正文缺 "${SECTION}" 段; 本 PR 的关联面候选: ${cands.map((c) => c.id).join(", ")}`];
  const errs = [];
  for (const c of cands) {
    const s = said.get(c.id);
    if (!s) errs.push(`${c.id}: 没表态 (${c.why}; 要看: ${c.then.join("; ")})`);
    else if (!DONE.test(s) && !SKIP.test(s)) errs.push(`${c.id}: "${s}" 不算表态, 写 "已跟" 或 "不跟, 理由: ..."`);
  }
  return errs;
}

/** 可以直接贴进 PR 正文的段。 */
export function template(cands) {
  if (!cands.length) return `${SECTION}\n\n- 无候选 (规则表没命中)\n`;
  return [SECTION, "", ...cands.map((c) => `- ${c.id}: 已跟 / 不跟, 理由: ...  <!-- ${c.why}; 要看: ${c.then.join("; ")} -->`), ""].join("\n");
}

const git = (...a) => execFileSync("git", a, { encoding: "utf8", maxBuffer: 64 << 20 }).trim();
const changed = (base) => git("diff", "--name-only", `${git("merge-base", base, "HEAD")}...HEAD`).split("\n").filter(Boolean);
const readHead = (f) => (existsSync(f) ? readFileSync(f, "utf8") : "");

function walk(dir, out = []) {
  for (const n of readdirSync(dir)) {
    if (n === "node_modules" || n === ".git" || n === "build" || n === "dist") continue;
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p.replace(/^\.\//, ""));
  }
  return out;
}

function selfTest() {
  const rules = {
    rules: [{ id: "r1", when: ["^a/x\\.ts$"], then: ["b"], why: "w" }, { id: "r2", when: ["^p/.*\\.ts$"], match: "PATH_X\\s*=", then: ["gen"], why: "w" }],
    pairs: [{ id: "p1", title: "t", web: ["^web/a\\.tsx$"], android: ["^and/A\\.kt$"] }],
  };
  const eq = (a, b, m) => {
    if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
  };
  eq(candidates(["a/x.ts"], rules).map((c) => c.id), ["r1"], "规则命中");
  eq(candidates(["p/y.ts"], rules, () => "const z = 1").map((c) => c.id), [], "match 不中不算");
  eq(candidates(["p/y.ts"], rules, () => "export const PATH_X = 1").map((c) => c.id), ["r2"], "match 中");
  eq(candidates(["web/a.tsx"], rules).map((c) => c.id), ["p1"], "只动 Web 一边是候选");
  eq(candidates(["web/a.tsx", "and/A.kt"], rules).map((c) => c.id), [], "两端都动了不是候选");
  const c = candidates(["a/x.ts", "and/A.kt"], rules);
  eq(verify(c, "x").length, 1, "缺段");
  eq(verify(c, `${SECTION}\n- r1: 已跟\n- p1: 不跟, 理由: Web 没有这个入口\n`), [], "表态齐");
  eq(verify(c, `${SECTION}\n- r1: 已跟\n- p1: 不跟\n`).length, 1, "不跟要理由");
  eq(verify(c, `${SECTION}\n- r1: 回头再说\n- p1: 已跟\n`).length, 1, "随便写不算");
  eq(verify(c, `${SECTION}\n- r1: 已跟\n## 测试\n- p1: 已跟\n`).length, 1, "别的段里的不算");
  eq(verify([], ""), [], "没候选不要段");
  // 规则表本身不腐: 每条正则至少对上仓库里一个文件
  const real = loadRules();
  const all = walk(".");
  const dead = [...real.rules.flatMap((r) => r.when.map((w) => [r.id, w])), ...real.pairs.flatMap((p) => [...p.web, ...p.android].map((w) => [p.id, w]))].filter(([, w]) => !all.some((f) => new RegExp(w).test(f)));
  if (dead.length) throw new Error(`规则表里这些正则对不上任何文件 (文件改名或删了, 改 ${RULES_FILE}): ${dead.map(([id, w]) => `${id} ${w}`).join("; ")}`);
  console.log(`assoc-gate 自测通过 (${real.rules.length} 条规则, ${real.pairs.length} 组两端成对)`);
}

function main(argv) {
  const arg = (k) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : undefined);
  if (argv.includes("--self-test")) return selfTest();
  const rules = loadRules();
  let base = arg("--base") ?? "origin/main";
  let body = arg("--body-file") ? readFileSync(arg("--body-file"), "utf8") : "";
  if (argv.includes("--event")) {
    const ev = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
    body = ev.pull_request?.body ?? "";
    base = `origin/${ev.pull_request?.base?.ref ?? "main"}`;
  }
  const cands = candidates(changed(base), rules, readHead);
  if (argv.includes("--list")) {
    for (const c of cands) console.log(`${c.id}: ${c.why}\n  由: ${c.by.join(", ")}\n  要看: ${c.then.join("; ")}`);
    console.log(`\n${template(cands)}`);
    return;
  }
  const errs = verify(cands, body);
  if (errs.length) {
    console.error(`关联面表态不齐 (规范 docs/process/assoc-review.md):\n${errs.map((e) => `- ${e}`).join("\n")}\n\n可粘贴的段:\n${template(cands)}`);
    process.exit(1);
  }
  console.log(cands.length ? `关联面表态齐: ${cands.map((c) => c.id).join(", ")}` : "关联面: 规则表没命中, 无候选");
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main(process.argv.slice(2));
