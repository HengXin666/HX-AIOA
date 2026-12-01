import { CORE_SKILL } from "@hx-aioa/protocol";
import { MUST_INSTALL, PUSH_DOC, PUSH_NAME, agentSetup, installSteps, jobStep, jobTask, setupIntro, taskBlock, updatePolicy, type SetupOpts } from "./agent-prompt";

// 仅推送接入语 (#168, docs/agent-push.md): Agent 用自己的定时跑主人的任务, 有结果时推到群里, 不按群消息逐条回复。
// 每轮怎么做 (看反馈, 去重, 推送格式) 写在核心 skill 的 "仅推送接法" 一节, 这里只留装法与授权。改动必须升核心大号 (check:plugins 校验)
const FEED_LINE = "本群按信息流展示: 推送按 skill 的 references/feed.md 发 feed 消息。";

/** 定时任务的内容: 仅推送一轮。 */
export function pushTrigger(title: string, task?: string): string {
  const line = `按 ${CORE_SKILL} skill 的仅推送接法处理群 "${title}" 一轮。`;
  return task ? `${line}每轮任务: ${task}` : line;
}

export function agentPush(base: string, o: SetupOpts): string {
  return [
    ...setupIntro(base, o),
    ...taskBlock(o),
    "",
    `接法: ${PUSH_NAME} (说明见 ${PUSH_DOC})。依次执行 (需要 Node 22+), ${MUST_INSTALL}`,
    ...installSteps(base, o),
    jobStep(o, "用你自己的定时任务跑, 多久一次你自己定, 内容照抄下面这段:"),
    "",
    pushTrigger(o.title, jobTask(o)),
    "",
    ...(o.view === "feed" ? [FEED_LINE] : []),
    updatePolicy(o.auto),
  ].join("\n");
}

/** 按 Agent 的接法生成接入语: 不写为完整接入。 */
export function setupFor(base: string, o: SetupOpts): string {
  return o.mode === "push" ? agentPush(base, o) : agentSetup(base, o);
}
