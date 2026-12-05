// 接入云 Agent 时给主人看的引导文案 (#161), 与安卓 ui/agents/TaskGuide.kt 一致; 默认任务由服务端下发 (core/client-prompts)
import type { AgentMode, TaskTemplate } from "@hx-aioa/protocol";

// 默认任务之后的 "自定义": 清空任务框自己写
export const TASK_CUSTOM: TaskTemplate = { key: "custom", label: "自定义", task: "" };

export const TASK_TIPS = [
  "什么时候算有事: 我在群里说话, 某个网页或仓库有变化, 每天固定时刻。",
  "做什么: 回答, 整理成待办, 汇总, 提醒, 去某处查一下。",
  "结果什么样: 一句结论, 清单, 带链接的简报; 要不要响铃 (需要我)。",
  "没事时怎么办: 写上 \"没有就不出声\", 最省额度也最不打扰。",
];

export const TASK_EXAMPLE = "例: 盯着 HX-AIOA 的 issue, 有人提新 issue 时在群里发一条: 标题, 一句话说要做什么, 链接; 没有新的就不出声。";

export const TXT_SCHEDULE =
  "多久跑一次不用选: 它按事件集中的时段自动安排 (群里有人说话的时间, 或任务要盯的来源发新内容的时间), 闲时少跑, 没事时几乎不花额度。想要固定时刻 (如每天 9 点), 写进任务或之后在群里跟它说, 它照做并替你权衡。";

// 复制接入语前的提示 (#165): 任务只有一处, 在 "要你做的事" 那一段
export const TXT_TASK_FILL = "复制后先找到 \"要你做的事\" 那一段 (两条 === 线中间), 把尖括号那一行换成你的任务再发。别加在最后, 不然它会当成一句普通的话。";
export const TXT_TASK_SET = "任务已经写在 \"要你做的事\" 那一段 (两条 === 线中间), 想改就改那一段再发。";
export const TXT_TASK_KEEP = "它会保留原来定时任务里写的任务, 不用重写; 想换任务就在群里跟它说。";

export const TXT_AGENT_INTRO = "云 Agent 是你的 AI 助理, 群主用群密钥接入, 定时或常驻在云端跑: 接入后它在这个群里收你的话, 干活, 引用回复结果。";

// 接法 (#168), 与安卓 TaskGuide.kt 一致
export const MODE_CHOICES: { mode: AgentMode; label: string }[] = [
  { mode: "full", label: "完整接入 (推荐)" },
  { mode: "push", label: "仅推送" },
];
export const TXT_MODE_HINT = "仅推送: 装好命令行与 skill 后用它自己的定时跑任务, 有结果推到群里, 不逐条回复; 每轮先看你在群里的回话, 按你的反馈调整推送。";
export const TXT_SEND_FULL = "整段接入语发给它, 它会自己装好, 建定时并报到。密钥只显示这一次。";
export const TXT_SEND_PUSH = "整段接入语发给它, 它用自己的定时跑任务, 第一次推送成功就算接入。密钥只显示这一次。";

export const pushNextSteps = (name: string) => [
  `${name} 每轮先看你在群里的回话: 说哪类推得好它就多推, 说不要的就少推。`,
  "想改任务或定时, 直接改它那边的定时任务。",
  "群的展示方式改了, 在 Agent 设置里复制新的接入语重发。",
];

export const nextSteps = (name: string) => [
  `有事直接在群里说, 或 @${name}; 它下次醒来就处理并引用回复。`,
  "长期的规矩 (偏好, 格式, 什么时候提醒你) 说一次, 它会记进长期记忆。",
  "想改定时或任务, 也在群里说; 换一个 Agent 就在 App 的 Agent 设置里重新接入。",
];
