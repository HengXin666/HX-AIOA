import type { CrRoundState, CrRunState } from "@hx-aioa/protocol";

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

// 评审界面 (#2273 S7): 界面 id, 按钮动作名, 没绑库时的提示, 轮次上限的上界, PR 列表取多少条
export const CR_VIEW = "hengxin666.codereview.page";
export const CR_VIEW_CALL = { save: "repo.save", edit: "repo.edit", toggle: "repo.toggle", drop: "repo.drop", open: "pr.open", stop: "pr.stop", rerun: "pr.rerun", home: "home" } as const;
export const CR_UI_NO_STORE = "评审存储不可用, 需部署令牌 D1 Edit 权限建库";
export const CR_STOPPED_BY_OWNER = "主人在界面停了评审, 这一轮收掉";
export const CR_ROUNDS_MAX = 10;
export const CR_RUNS_SHOWN = 100;
// 总览的收敛趋势与每个 PR 的评审 Agent 取最近多少轮 (一条查询, 读行数的上限)
export const CR_ROUNDS_SHOWN = 200;
// 仓库配置的选人范围与评审要点 (#2273 r8): 要点原样进提示词的上限, 分组名的上限, 全局提示词页的地址
export const CR_NOTES_MAX = 2000;
export const CR_POOL_MAX = 64;
export const CR_POOL_ALL = "全部账号";
export const crPromptHref = (id: string) => `#/me/prompts/${id}`;

// 排程与开轮 (#2273 S4): 防抖, 本轮令牌有效期, 派出后多久没交算超时, 连续几轮没审完就停, 没开成隔多久再试
export const CR_DEBOUNCE_MS = 2 * 60_000;
export const CR_GRANT_TTL_MS = 90 * 60_000;
export const CR_ROUND_TIMEOUT_MS = 45 * 60_000;
export const CR_MISS_MAX = 2;
export const CR_RETRY_MS = 10 * 60_000;
export const CR_REPO_TTL_MS = 10 * 60_000;
export const CR_DUE_TIMER = "codereview:due";
export const CR_SUBMIT_ACTION = "hengxin666.codereview.submit";
export const CR_GROUP_TITLE = "代码评审";
export const CR_SESSION_PROMPT = "codereview-session";
export const CR_ROLLBACK_PROMPT = "codereview-rollback";

export const CR_SKIP = { draft: "草稿 PR 不审", same: "head 没变", noRun: "这个 PR 还没有评审记录", top: "已到轮次上限" } as const;
export const CR_HALT_TEXT = { closed: "PR 已关掉", final: "已到轮次上限, 给过最终结论", stopped: "连续没审完已停, 等主人点再审一轮" } as const;
export const CR_NO_AGENT = "选人范围里没有可派的云 Agent (忙, 额度用完或工作区不通)";
export const CR_NO_BASE = "还没记下服务地址 (开过一次桥接或外接令牌请求后才有), 开不了评审会话";
export const CR_SUPERSEDED = "推了新提交, 这一轮作废, 按新提交重开";
export const CR_RUN_ENDED = "PR 已关或这个 PR 的评审已停, 这一轮收掉";
export const CR_WS_NO_LOGIN = "工作区没有给这把令牌登录段, 本轮只看 diff";
export const CR_TIMED_OUT = "派出 45 分钟还没交结果, 已超时";
export const crAgentName = (number: number, n: string) => `代码评审-PR${number}第${n}轮`;
export const crSessionTitle = (repo: string, number: number, n: string) => `评审 ${repo}#${number} 第 ${n} 轮`;
export const crVcsNoPost = (repo: string) => `${repo} 的评审没发出去: 仓库配置人没有可用的代码托管授权 (启用 GitHub 授权插件, 放行这个仓库, 令牌要 Pull requests 写)`;
export const crSendFail = (e: unknown) => `评审会话没发出去: ${e instanceof Error ? e.message : String(e)}`;

// run 与轮的状态值 (多处比较与写入用同一份)
export const CR_RUN = { idle: "idle", queued: "queued", running: "running", final: "final", closed: "closed", stopped: "stopped" } as const satisfies Record<CrRunState, CrRunState>;
export const CR_ROUND = { dispatched: "dispatched", submitted: "submitted", published: "published", expired: "expired", failed: "failed" } as const satisfies Record<CrRoundState, CrRoundState>;

// 逐轮收敛 (#2273 S6): 答复轮在最后一条回复后多久开, 每个 PR 最多几次; GitHub 上的已解决多久内算我们自己触发的
export const CR_REPLY_DELAY_MS = 10 * 60_000;
export const CR_REPLY_MAX = 3;
export const CR_OURS_WINDOW_MS = 60_000;
export const CR_BASE_LOST = "上轮看的提交读不到了 (强推过), 下面按补丁变了的文件给全量行号 diff, 新发现只限这些文件里的增删行";
// 主人在同一提交上点了再审一轮 (审过的提交已清掉)
export const CR_RERUN_SAME = "主人点了再审一轮: 下面只给相对上轮补丁变了的文件 (提交没变时为空), 逐条核对待核对的条目";
export const CR_PR_CLOSED = "PR 关掉";
export const crStopNote = (misses: number, why: string) => `连续 ${misses} 轮没审完, 已停开新轮 (最后一次: ${why}); 主人可在评审界面点 "再审一轮"。`;
