#!/usr/bin/env node
// issue 冷读格式检查 (规范: .agents/skills/hx-aioa-issue/SKILL.md)
// 用法: node tools/issue-lint.mjs <正文文件>  或  ISSUE_BODY=... node tools/issue-lint.mjs
import { readFileSync } from "node:fs";

export const SECTIONS = ["现状", "为什么要改", "方案", "不做", "验收", "关联"];

export function lint(body) {
  const errs = [];
  const text = (body || "").replace(/<!--[\s\S]*?-->/g, "");
  if (!/^>\s*状态:/m.test(text)) errs.push("缺少顶部状态行 `> 状态: ...`");
  let last = -1;
  for (const name of SECTIONS) {
    const re = new RegExp(`^##\\s+${name}\\s*$`, "m");
    const m = re.exec(text);
    if (!m) { errs.push(`缺少段落 \`## ${name}\``); continue; }
    if (m.index < last) errs.push(`\`## ${name}\` 顺序不对`);
    last = m.index;
    const rest = text.slice(m.index + m[0].length);
    const next = rest.search(/^##\s/m);
    const content = (next < 0 ? rest : rest.slice(0, next)).trim();
    if (!content) errs.push(`\`## ${name}\` 是空的`);
  }
  if (/\/(home|Users|workspace)\/[\w.-]+\//.test(text)) errs.push("出现了本机绝对路径, 改成仓库相对路径");
  if (/(上面说的|之前说的|如前所述)/.test(text)) errs.push("出现 `上面说的` 一类指代, 冷读看不懂, 展开写");
  const verify = /^##\s+验收\s*$([\s\S]*?)(^##\s|$(?![\s\S]))/m.exec(text);
  if (verify && !/- \[[ x]\]/.test(verify[1])) errs.push("`## 验收` 需要至少一条勾选项 `- [ ]`");
  return errs;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.argv[2] === "--self-test") {
    const ok = "> 状态: 未开始\n## 现状\na\n## 为什么要改\nb\n## 方案\nc\n## 不做\nd\n## 验收\n- [ ] e\n## 关联\n#1\n";
    const bad = "## 方案\n上面说的那个\n";
    if (lint(ok).length) { console.error("自测失败: 合格样例报错", lint(ok)); process.exit(1); }
    if (lint(bad).length < 5) { console.error("自测失败: 不合格样例漏报"); process.exit(1); }
    console.log("issue-lint 自测通过");
    process.exit(0);
  }
  const body = process.argv[2] ? readFileSync(process.argv[2], "utf8") : process.env.ISSUE_BODY;
  const errs = lint(body);
  if (errs.length) {
    console.error("issue 不符合冷读格式 (.agents/skills/hx-aioa-issue/SKILL.md):\n- " + errs.join("\n- "));
    process.exit(1);
  }
  console.log("issue 冷读格式通过");
}
