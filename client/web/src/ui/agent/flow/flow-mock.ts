import type { WfRun, WfRunsResp } from "@hx-aioa/protocol";

// dev 截图用 (?mock=chatshell&flow): 三次评审, 一次通过, 一次需改退回, 一次进行中
const S = { gateway: "g", accountId: "a", projectId: "p" };
const base = { repo: "HengXin666/HX-AIOA", node: "review", attempt: 1, session: S, uid: "u1", reviewer: "ctx_r", name: "评审员", alert: "100011", rollbacks: 0 } as const;
const HOUR = 3_600_000;
const run = (n: number, sha: string, title: string, ago: number, extra: Partial<WfRun>): WfRun => ({ ...base, key: `HengXin666/HX-AIOA#${n}@${sha}`, number: n, sha, title, url: `https://github.com/HengXin666/HX-AIOA/pull/${n}`, at: Date.now() - ago * HOUR, state: "settled", ...extra });

export function mockFlowRuns(enabled: boolean): WfRunsResp {
  return {
    enabled,
    runs: [
      run(806, "a1b2c3d4e5", "feat(web): 工作流页", 0.2, { state: "started" }),
      run(804, "9f8e7d6c5b", "fix(web): 群聊默认回到 QQ 左右气泡", 1, { verdict: "通过", route: "done" }),
      run(802, "1234abcd99", "fix(chat): 输入框任意位置打 @ 都弹候选", 2, { verdict: "需改", route: "rollback", rollbacks: 1 }),
    ],
  };
}
