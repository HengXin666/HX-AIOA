import { PATH_CLIENT_PROMPTS, SETUP_TASK_FILL, SETUP_TASK_KEEP, SETUP_TASK_MARK, taskTemplates, type ClientPrompts } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { MOCK_USERS } from "../../core/projects-mock";
import { mockApi, mockSignIn } from "../dev/harness";
import { AgentOnboard } from "./AgentOnboard";

// ?mock=onboard: 接入群 Agent 弹窗, 默认任务来自服务端 client-prompts (这里用仓库里的默认正文), 选中第一条 (#313 P2)
const RAW = import.meta.glob<string>("../../../../../server/src/prompts/{task-templates,issue-session}.md", { query: "?raw", import: "default", eager: true });
const text = (id: string) => (Object.entries(RAW).find(([p]) => p.endsWith(`/${id}.md`))?.[1] ?? "").replace(/\n$/, "");
const TEXTS: ClientPrompts = { tasks: taskTemplates(text("task-templates")), issue: text("issue-session"), marks: { mark: SETUP_TASK_MARK, fill: SETUP_TASK_FILL, keep: SETUP_TASK_KEEP } };
const CHANNEL = "c_demo";

mockApi(MOCK_USERS[0]!, (path) => (path === PATH_CLIENT_PROMPTS ? TEXTS : undefined));
sessionStorage.setItem(`aioa.onboard.draft.${CHANNEL}`, JSON.stringify({ name: "整理员", task: TEXTS.tasks[0]?.task ?? "", mode: "full" }));

export default function OnboardHarness() {
  const [ready, setReady] = useState(false);
  useEffect(() => void mockSignIn().then(setReady), []);
  return <div className="h-screen w-full bg-background">{ready && <AgentOnboard channel={CHANNEL} open onClose={() => undefined} />}</div>;
}
