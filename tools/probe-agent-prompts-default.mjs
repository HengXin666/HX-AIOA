// 由 tools/gen-prompts.ts 从 server/src/prompts 的 .md 生成 (npm run gen:prompts), 不要手改
export const PROBE_PROMPT_DEFAULTS = {
  "probe-orch": {
    "instructions": "HX-AIOA 编排 (hx-orch): 你可以把一块独立的工作派给另一种 CLI Agent (例如 Codex 派 Claude Code, Claude Code 派 Codex), 它在同一个项目目录里开一个子会话干活, 用户在网页上能看到它。\n- 先调 list_agents 看有哪些 Agent 和模型; 用户点名了哪个 Agent 就用哪个, 没点名时按任务挑, 不确定就用和你不同的另一种 Agent 做交叉检查。\n- spawn_agent 只带 task: 子 Agent 看不到你的对话, 把目标, 相关文件, 约束和完成标准写清楚。不要在 task 里放密钥。\n- 需要它的结果才能继续时用 wait_agent (单次最多 {{waitMax}} 秒, 没完就再等)。不急就先做别的: 子 Agent 完成时会以一条消息回到你这里。\n- 追问或补充用 send_agent; 不再需要就 cancel_agent。状态 waiting_approval 表示子 Agent 在等用户审批, 告诉用户去网页上处理。\n- 多个子 Agent 同时改同一个目录会互相冲突, 让它们改不同的文件。",
    "child": "[HX-AIOA 子任务] 你是 {{parent}} 派出的子 Agent, 和它在同一个项目目录里。只做下面这件事, 自己完成, 不要再派别的 Agent; 做完用最后一条消息写清结果 (改了哪些文件, 结论), 它会原样交回给 {{parent}}。",
    "wake": "[HX-AIOA 子 Agent 完成] 你派出的子 Agent 交回了结果, 据此继续 (需要时用 send_agent 追问):\n\n{{results}}"
  },
  "probe-handoff": {
    "switch": "[HX-AIOA 交接] 这段对话之前由 {{from}} 进行, 现在换成你在同一个项目目录里接着做。",
    "resume": "[HX-AIOA 交接] 之前的 {{from}} 会话没能恢复, 这是同一个项目目录里的新会话, 请接着做。",
    "intro": "下面是之前的对话记录, 当作已经发生过的上下文; 不要重复已经完成的工作, 需要时自己去读文件确认现状。\n记录结束后才是用户这次的新消息。",
    "omitted": "(较早的 {{count}} 条记录已省略)",
    "end": "[记录结束]"
  },
  "probe-attachments": {
    "saved": "[附带的{{kind}} \"{{name}}\" 已存到: {{file}}]",
    "failed": "[附带的{{kind}} \"{{name}}\" 没能存下: {{err}}]",
    "inline": "[附带的文件 \"{{name}}\":]\n{{text}}"
  }
};
