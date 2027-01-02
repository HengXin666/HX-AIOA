// check-docs 的体检主循环: 给仓库根与目标, 返回 { docs, findings, summaries, errors, warns }
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { CHECKERS, SOFT_DOCS } from "./checkers.mjs";
import { buildIndex } from "./repo-index.mjs";

// 体检范围: 所有 AGENTS.md, docs/ 与 skills/ 下的 md, 根 README.md
const inScope = (f) => f.endsWith(".md") && (f === "README.md" || f.endsWith("/AGENTS.md") || f === "AGENTS.md" || f.startsWith("docs/") || f.startsWith("skills/"));

export function checkDocs(root, { targets = [], only = null } = {}) {
  const idx = buildIndex(root);
  const underTarget = (f) => !targets.length || targets.some((t) => t === "" || f === t || f.startsWith(t + "/"));
  const docs = [...idx.files].filter((f) => inScope(f) && underTarget(f)).sort();
  if (targets.length && !docs.length) for (const t of targets) if (statSync(join(root, t), { throwIfNoEntry: false })?.isFile()) docs.push(t);

  const checkers = CHECKERS.filter((c) => !only || only.has(c.id));
  const findings = [];
  const hits = new Map(checkers.map((c) => [c.id, []]));
  for (const file of docs) {
    const md = readFileSync(join(root, file), "utf8");
    const soft = SOFT_DOCS.some((re) => re.test(file));
    for (const c of checkers) {
      const seen = new Set();
      for (const r of c.extract(md, file)) {
        hits.get(c.id).push({ ...r, file });
        const res = c.verify(r, idx, file);
        if (res === true) continue;
        const key = `${r.line}\0${r.ref}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const level = c.level === "error" && soft ? "warn" : c.level;
        findings.push({ file, line: r.line, checker: c.id, level, ref: r.ref, reason: res });
      }
    }
  }
  const summaries = Object.fromEntries(checkers.filter((c) => c.summarize).map((c) => [c.id, c.summarize(hits.get(c.id))]));
  const errors = findings.filter((f) => f.level === "error").length;
  return { docs, checkers, findings, summaries, errors, warns: findings.length - errors };
}
