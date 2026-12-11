import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { CORE_SKILL, CORE_SKILL_VERSION, PROMPT_VERSION_RULE } from "@hx-aioa/protocol";
import { checkSkillBumps } from "../../tools/skill-check";

// #313 定下的版本门禁: check:plugins 的报错与文档说的是同一句
const SETUP = join("server", "src", "prompts", "setup-new.md");

function put(root: string, path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

test("接入语默认正文改了没升大号: check:plugins 报错并写明运行时覆盖不受此限", () => {
  const root = mkdtempSync(join(tmpdir(), "aioa-gate-"));
  try {
    const git = (...a: string[]) => execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...a], { cwd: root, stdio: "ignore" });
    put(root, join("skills", CORE_SKILL, "manifest.json"), JSON.stringify({ name: CORE_SKILL, version: CORE_SKILL_VERSION, files: [] }));
    put(root, SETUP, "旧正文\n");
    git("init", "-q");
    git("add", "-A");
    git("commit", "-qm", "base");
    put(root, SETUP, "新正文\n");
    const errors: string[] = [];
    checkSkillBumps("HEAD", root, join(root, "plugins"), [], errors);
    assert.equal(errors.length, 1);
    assert.match(errors[0]!, /必须升大号/);
    assert.ok(errors[0]!.endsWith(PROMPT_VERSION_RULE));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("提示词接口与 skill 设计文档逐字写着同一条版本门禁", () => {
  for (const doc of ["docs/api/prompts.md", "docs/design/agent-skill.md"]) {
    assert.ok(readFileSync(new URL(`../../${doc}`, import.meta.url), "utf8").includes(PROMPT_VERSION_RULE), `${doc} 没有逐字写 PROMPT_VERSION_RULE`);
  }
});
