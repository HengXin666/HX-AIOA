#!/usr/bin/env node
// 测试保护 (#2424 i5): PR 删测试, 删断言, 新加 skip / only / todo 时标红, 要打 "需评审" 标签由主人看过; 防写代码的 Agent 改弱测试让 CI 变绿
//   node tools/tests-guard.mjs --base <ref> [--label 需评审]   核对 base...HEAD
//   node tools/tests-guard.mjs --self-test
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const LABEL = "需评审";
const TEST_FILE = /(^|\/)(test|tests)\/.*\.(ts|mts|mjs|js|py|kt)$|\.(test|spec)\.[cm]?[jt]sx?$|Test\.kt$/;
const CASE = /\b(test|it)(\.\w+)?\s*\(|^\s*def test_|@Test\b/gm;
const ASSERT = /\bassert\w*\b|\bexpect\s*\(/g;
const WEAKEN = /\.(skip|only|todo)\s*\(|\{\s*(skip|only|todo)\s*:\s*true|@(Ignore|Disabled)\b|pytest\.mark\.skip/g;

const count = (text, re) => (text.match(re) ?? []).length;

/** 一个文件改动前后: 用例数, 断言数降了, 或新加了跳过 / 只跑, 给原因。 */
export function weakened(file, before, after) {
  const why = [];
  const d = (re) => count(after, re) - count(before, re);
  if (d(CASE) < 0) why.push(`用例少了 ${-d(CASE)} 个`);
  if (d(ASSERT) < 0) why.push(`断言少了 ${-d(ASSERT)} 处`);
  if (d(WEAKEN) > 0) why.push(`新加 skip / only / todo ${d(WEAKEN)} 处`);
  return why.map((w) => `${file}: ${w}`);
}

const git = (args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 << 20 });
const show = (ref, f) => {
  try {
    return git(["show", `${ref}:${f}`]);
  } catch {
    return "";
  }
};

function main(base, labels) {
  const files = git(["diff", "--name-only", `${base}...HEAD`]).split("\n").filter((f) => TEST_FILE.test(f));
  const mb = git(["merge-base", base, "HEAD"]).trim();
  const hits = files.flatMap((f) => weakened(f, show(mb, f), show("HEAD", f)));
  if (!hits.length) return console.log(`测试保护通过 (改了 ${files.length} 个测试文件, 没有改弱)`);
  const msg = `这个 PR 改弱了测试:\n${hits.join("\n")}`;
  if (labels.includes(LABEL)) return console.log(`${msg}\n已打 "${LABEL}" 标签, 交主人评审 (CODEOWNERS 要主人批准)`);
  console.error(`${msg}\n确实要改: PR 打 "${LABEL}" 标签并在正文写理由, 由主人评审`);
  process.exit(1);
}

function selfTest() {
  const t1 = 'test("a", () => { assert.equal(1, 1); assert.ok(2); });\n';
  const cases = [
    [weakened("x.test.ts", t1, 'test("a", () => { assert.equal(1, 1); });\n').length, 1, "删断言"],
    [weakened("x.test.ts", t1 + t1, t1).length, 2, "删用例"],
    [weakened("x.test.ts", t1, t1.replace("test(", "test.skip(")).length, 1, "加 skip"],
    [weakened("x.test.ts", t1, 'test("a", { only: true }, () => { assert.equal(1, 1); assert.ok(2); });\n').length, 1, "加 only"],
    [weakened("x.test.ts", t1, t1 + t1).length, 0, "加用例不算"],
  ];
  const bad = cases.filter(([got, want]) => got !== want);
  if (bad.length) {
    console.error(bad.map(([got, want, what]) => `${what}: 得 ${got} 要 ${want}`).join("\n"));
    process.exit(1);
  }
  console.log(`测试保护自测通过 (${cases.length} 例)`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const a = process.argv.slice(2);
  const arg = (k) => (a.includes(k) ? a[a.indexOf(k) + 1] : undefined);
  if (a.includes("--self-test")) selfTest();
  else main(arg("--base") ?? "origin/main", (arg("--label") ?? "").split(","));
}
