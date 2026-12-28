import type { CrRoundState } from "@hx-aioa/protocol";

// 代码评审动作 (#2273 S3) 的上限与报错; 面向 Agent 的文字都在这里
export const CR_ROUNDS_DEFAULT = 4;
export const CR_FILE_MAX_LINES = 400;
export const CR_DIFF_TEXT_MAX = 150_000;
export const CR_PR_BODY_MAX = 3000;
export const CR_PR_CACHE_MAX = 8;
export const CR_SHA_SHOWN = 7;
export const CODE_PR_UNREADABLE = "vcs_unreadable";

export const CR_ROUND_ONLY = "代码评审动作只认本轮评审令牌 (hxaioa ctx login 登录的那把)";
export const CR_NO_ROUND = "这把令牌没有对应的评审轮";
export const CR_RACE = "本轮状态刚变了, 先 show 看看现在的状态";
export const crUnreadable = (repo: string) => `读不到 ${repo} 的这个 PR: 仓库配置人没有可用的代码托管授权 (启用 GitHub 授权插件并放行这个仓库)`;
export const crWrongRound = (mine: string, asked: string) => `这把令牌属于第 ${mine} 轮, 不能交第 ${asked} 轮`;
export const crOverLimit = (max: number) => `本轮已交 ${max} 次, 不能再交`;
export const crBadSubmit = (errors: string[]) => `结果的格式不对, 改好再交 (不占次数): ${errors.join("; ")}`;
export const crNoFile = (path: string) => `这一轮的改动里没有文件 ${path}`;
export const crFileUnreadable = (path: string, ref: string) => `读不到 ${path} (提交 ${ref})`;

// 轮不在 dispatched 时交结果的报错
export const CR_STATE_TEXT: Record<Exclude<CrRoundState, "dispatched">, string> = {
  submitted: "本轮结果已交并过了闸门, 不用再交",
  published: "本轮已发布, 不能再交",
  expired: "本轮已超时作废, 这把令牌对应的轮已结束",
  failed: "本轮已失败结束, 不能再交",
};
