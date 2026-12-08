import { PATH_CLIENT_PROMPTS, SETUP_TASK_FILL, SETUP_TASK_KEEP, SETUP_TASK_MARK, taskTemplates, type ClientPrompts } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { MOCK_USERS } from "../../core/projects-mock";
import { AgentConnect } from "../chat/connect/AgentConnect";
import { mockApi, mockSignIn } from "../dev/harness";

// ?mock=onboard: 群成员 + 里接入 Agent 的弹层 (#534); &family=cloud 看云 Agent 的两个 tab, &tab=poll 定时巡群 (默认任务用仓库里的默认正文)
const RAW = import.meta.glob<string>("../../../../../server/src/prompts/{task-templates,issue-session}.md", { query: "?raw", import: "default", eager: true });
const text = (id: string) => (Object.entries(RAW).find(([p]) => p.endsWith(`/${id}.md`))?.[1] ?? "").replace(/\n$/, "");
const TEXTS: ClientPrompts = { tasks: taskTemplates(text("task-templates")), issue: text("issue-session"), marks: { mark: SETUP_TASK_MARK, fill: SETUP_TASK_FILL, keep: SETUP_TASK_KEEP } };
const CHANNEL = "c_demo";
const q = new URLSearchParams(location.search);

mockApi(MOCK_USERS[0]!, (path) => (path === PATH_CLIENT_PROMPTS ? TEXTS : undefined));
sessionStorage.setItem(`aioa.onboard.draft.${CHANNEL}`, JSON.stringify({ name: "整理员", task: TEXTS.tasks[0]?.task ?? "", mode: "full" }));

export default function OnboardHarness() {
  const [ready, setReady] = useState(false);
  useEffect(() => void mockSignIn().then(setReady), []);
  const family = q.get("family") === "cloud" ? "cloud" : "local";
  const tab = q.get("tab") === "poll" ? "poll" : "user";
  return <div className="h-screen w-full bg-background">{ready && <AgentConnect channel={CHANNEL} family={family} tab={tab} open onClose={() => undefined} canPoll />}</div>;
}
