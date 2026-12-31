#!/usr/bin/env node
// 破坏性迁移门禁 (#2460): 服务端代码新增的 DROP TABLE / DROP COLUMN / RENAME 必须走 expand/contract 的第二步, 规则见 docs/deploy/upgrade.md
// 新增行或它上一行要有 "契约:" 注释; "契约: 派生" 是可重建的派生表或缓存, 不用抬版本; 其余收缩必须同一个 diff 抬高 SCHEMA_MIN_READER
// 用法: node tools/check-migrations.mjs [--base origin/main] [--report 路径] [--self-test]; 完整诊断写进报告文件, 终端超过 10 条只列数量
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const SRC = /^server\/src\/.+\.(ts|mjs|js)$/;
const DESTRUCTIVE = /\bDROP\s+(?:TABLE|COLUMN)\b|\bRENAME\s+(?:TO|COLUMN)\b|\bALTER\s+TABLE\s+[`"[]?\$?\{?[\w.]+\}?[`"\]]?\s+DROP\b/i;
const CONTRACT = /契约[:：]\s*(\S.*)?$/;
const DERIVED = /^派生/;
const MIN_READER = /^([+-])export const SCHEMA_MIN_READER = (\d+);/;
const CONSTANTS = "server/src/upgrade/constants.ts";
const SHOW_MAX = 10;

/** 解析 unified diff: 每个文件的新增行 (带上一行原文), 与 SCHEMA_MIN_READER 的新旧值 */
export function parseDiff(text) {
  const added = [];
  const reader = {};
  let file = "";
  let prev = "";
  let line = 0;
  for (const raw of text.split("\n")) {
    if (raw.startsWith("+++ ")) {
      file = raw.replace(/^\+\+\+ (b\/)?/, "");
      continue;
    }
    if (raw.startsWith("--- ") || raw.startsWith("diff ") || raw.startsWith("index ")) continue;
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(raw);
    if (hunk) {
      line = Number(hunk[1]);
      prev = "";
      continue;
    }
    if (file === CONSTANTS) {
      const m = MIN_READER.exec(raw);
      if (m) reader[m[1] === "+" ? "to" : "from"] = Number(m[2]);
    }
    if (raw.startsWith("-")) continue;
    const body = raw.slice(1);
    if (raw.startsWith("+")) added.push({ file, line, text: body, prev });
    prev = body;
    line++;
  }
  return { added, bumped: reader.to !== undefined && reader.to > (reader.from ?? 0) };
}

/** 逐条判: 没标契约, 或标了收缩却没抬 SCHEMA_MIN_READER */
export function check(diff) {
  const { added, bumped } = parseDiff(diff);
  const issues = [];
  for (const a of added) {
    if (!SRC.test(a.file) || !DESTRUCTIVE.test(a.text)) continue;
    const tag = CONTRACT.exec(a.text) ?? CONTRACT.exec(a.prev);
    const at = `${a.file}:${a.line}`;
    if (!tag) issues.push({ at, rule: "missing-contract", text: a.text.trim(), fix: "破坏性 SQL 先在上一次发版停止读写旧结构, 这一行或上一行写 // 契约: <扩展那步的迁移键或 issue>; 可重建的派生表写 // 契约: 派生" });
    else if (!DERIVED.test(tag[1] ?? "") && !bumped) issues.push({ at, rule: "min-reader-not-bumped", text: a.text.trim(), fix: `收缩型迁移要在 ${CONSTANTS} 抬高 SCHEMA_MIN_READER (与 SCHEMA_CODE 一起), 旧代码回滚时只读不写` });
  }
  return issues;
}

function report(issues, path) {
  if (path) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify({ ok: issues.length === 0, count: issues.length, issues }, null, 2));
  }
  if (!issues.length) return console.log("破坏性迁移门禁: 通过");
  const byRule = Object.groupBy(issues, (i) => i.rule);
  console.error(`破坏性迁移门禁: ${issues.length} 条 (${Object.entries(byRule).map(([r, l]) => `${r} ${l.length}`).join(", ")})${path ? `, 完整报告 ${path}` : ""}`);
  if (issues.length <= SHOW_MAX) for (const i of issues) console.error(`- ${i.at} [${i.rule}] ${i.text}\n  ${i.fix}`);
}

function selfTest() {
  const diff = (file, lines, extra = "") => `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -1,1 +1,${lines.length} @@\n${lines.join("\n")}\n${extra}`;
  const bump = `diff --git a/${CONSTANTS} b/${CONSTANTS}\n--- a/${CONSTANTS}\n+++ b/${CONSTANTS}\n@@ -3,1 +3,1 @@\n-export const SCHEMA_MIN_READER = 1;\n+export const SCHEMA_MIN_READER = 2;\n`;
  const cases = [
    ["没标契约的 DROP TABLE", diff("server/src/a.ts", ['+  sql.exec("DROP TABLE old_t");']), ["missing-contract"]],
    ["没标契约的 RENAME", diff("server/src/a.ts", ['+  sql.exec("ALTER TABLE file_v2 RENAME TO file");']), ["missing-contract"]],
    ["没标契约的删列", diff("server/src/a.ts", ["+  sql.exec(`ALTER TABLE ${t} DROP COLUMN x`);"]), ["missing-contract"]],
    ["标了契约没抬版本", diff("server/src/a.ts", ["+  // 契约: grp_ids_v1", '+  sql.exec("DROP TABLE old_t");']), ["min-reader-not-bumped"]],
    ["标了契约也抬了版本", diff("server/src/a.ts", ["+  // 契约: grp_ids_v1", '+  sql.exec("DROP TABLE old_t");']) + bump, []],
    ["派生表不用抬版本", diff("server/src/a.ts", ['+  sql.exec("DROP TABLE IF EXISTS cache_t"); // 契约: 派生, 下次唤醒重建']), []],
    ["上下文行里的旧 DROP 不算", diff("server/src/a.ts", [' sql.exec("DROP TABLE legacy");', "+  const x = 1;"]), []],
    ["删掉的 DROP 不算", diff("server/src/a.ts", ['-  sql.exec("DROP TABLE legacy");']), []],
    ["测试与文档不查", diff("server/test/a.test.ts", ['+  sql.exec("DROP TABLE t");']) + diff("docs/x.md", ["+DROP TABLE t"]), []],
    ["降版本不算抬高", diff("server/src/a.ts", ["+  // 契约: k", '+  sql.exec("DROP TABLE t");']) + bump.replace("= 1;", "= 3;"), ["min-reader-not-bumped"]],
  ];
  let bad = 0;
  for (const [name, d, want] of cases) {
    const got = check(d).map((i) => i.rule);
    if (JSON.stringify(got) !== JSON.stringify(want)) {
      bad++;
      console.error(`自测失败: ${name}: 期望 ${JSON.stringify(want)}, 实际 ${JSON.stringify(got)}`);
    }
  }
  const lineNo = check(diff("server/src/a.ts", [" a", " b", '+sql.exec("DROP TABLE t");']))[0]?.at;
  if (lineNo !== "server/src/a.ts:3") (bad++, console.error(`自测失败: 行号 ${lineNo}`));
  if (bad) process.exit(1);
  console.log(`check-migrations 自测: ${cases.length + 1} 条通过`);
}

const args = process.argv.slice(2);
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
if (args.includes("--self-test")) selfTest();
else {
  const base = opt("--base") ?? "origin/main";
  const diff = execFileSync("git", ["diff", "--unified=1", base, "HEAD", "--", "server/src"], { encoding: "utf8", maxBuffer: 64 << 20 });
  const issues = check(diff);
  report(issues, opt("--report"));
  if (issues.length) process.exit(1);
}
