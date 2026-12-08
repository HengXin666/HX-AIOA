// 接入云 Agent 时给主人看的引导文案 (#161), 与安卓 ui/agents/TaskGuide.kt 一致

// 复制接入语前的提示 (#165): 任务只有一处, 在 "要你做的事" 那一段
export const TXT_TASK_FILL = "复制后先找到 \"要你做的事\" 那一段 (两条 === 线中间), 把尖括号那一行换成你的任务再发。别加在最后, 不然它会当成一句普通的话。";
export const TXT_TASK_SET = "任务已经写在 \"要你做的事\" 那一段 (两条 === 线中间), 想改就改那一段再发。";
export const TXT_TASK_KEEP = "它会保留原来定时任务里写的任务, 不用重写; 想换任务就在群里跟它说。";

export const TXT_AGENT_INTRO = "云 Agent 是你的 AI 助理, 群主在群成员的 + 里接入, 长期定时在云端跑: 接入后它在这个群里收你的话, 干活, 引用回复结果。";
