#!/usr/bin/env node
// 文档体检: 路径, 接口, 端口, 禁用说法; 有 error 时退出码 1, warn 不影响
// 用法: node tools/check-docs.mjs [--json] [--only paths,api,ports,banned] [--errors-only] [--self-test] [文件或目录 ...]
import { dirname, resolve } from "node:path";
import { CHECKERS } from "./check-docs/checkers.mjs";
import { relTo } from "./check-docs/repo-index.mjs";
import { checkDocs } from "./check-docs/run.mjs";
import { selfTest } from "./check-docs/self-test.mjs";

const root = resolve(dirname(new URL(import.meta.url).pathname), "..");
const argv = process.argv.slice(2);
if (argv.includes("--self-test")) process.exit(selfTest() ? 0 : 1);
const json = argv.includes("--json");
const showWarn = !argv.includes("--errors-only");
const onlyAt = argv.indexOf("--only");
const only = onlyAt >= 0 ? new Set(argv[onlyAt + 1].split(",")) : null;
const targets = argv.filter((a, i) => !a.startsWith("--") && (onlyAt < 0 || i !== onlyAt + 1)).map((a) => relTo(root, resolve(a)));

if (only) for (const id of only) if (!CHECKERS.some((c) => c.id === id)) {
  console.error(`未知检查器 ${id}; 可选: ${CHECKERS.map((c) => c.id).join(", ")}`);
  process.exit(2);
}

const { docs, checkers, findings, summaries, errors, warns } = checkDocs(root, { targets, only });

if (json) {
  console.log(JSON.stringify({ docs: docs.length, errors, warns, findings, summaries }, null, 2));
} else {
  const byFile = new Map();
  for (const f of findings) if (showWarn || f.level === "error") byFile.set(f.file, [...(byFile.get(f.file) ?? []), f]);
  for (const [file, fs] of byFile) {
    console.log(file);
    for (const f of fs.sort((a, b) => a.line - b.line)) console.log(`  ${String(f.line).padStart(4)} ${f.level === "error" ? "E" : "w"} ${f.checker.padEnd(6)} ${f.ref}  ${f.reason}`);
  }
  if (summaries.ports?.length) {
    console.log("\n端口:");
    for (const p of summaries.ports) console.log(`  ${p.banned ? "E" : " "} ${String(p.port).padEnd(6)} ${p.files.join(", ")}`);
  }
  const counts = checkers.map((c) => `${c.id} ${findings.filter((f) => f.checker === c.id).length}`).join(", ");
  console.log(`\n${docs.length} 篇文档, ${errors} 个错误, ${warns} 个警告 (${counts})`);
}
process.exit(errors ? 1 : 0);
