import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { agentAccess, patrolState, type ChatAgent, type PatrolPhase } from "@hx-aioa/protocol";

// 接入状态机的唯一用例表 (#585): 两端界面与 server 都按它核对, 安卓 AgentAccessCasesTest 读同一份
type Case = { name: string; agent: ChatAgent; now: number; listening?: boolean; channel?: string; phase: PatrolPhase; steps: string; issues: string[] };
const FILE = new URL("../../protocol/src/v1/agent-lifecycle.cases.json", import.meta.url);
const cases = JSON.parse(readFileSync(FILE, "utf8")) as Case[];

for (const c of cases) {
  test(`接入状态: ${c.name}`, () => {
    const acc = agentAccess(c.agent, c.now, c.listening ?? false, c.channel);
    assert.equal(acc.steps.map((s) => s.state).join(","), c.steps, "步骤");
    assert.deepEqual(acc.issues.map((i) => i.key), c.issues, "中间态");
    assert.equal(patrolState(c.agent, c.now, c.listening ?? false).phase, c.phase, "阶段");
  });
}
