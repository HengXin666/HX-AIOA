import { PATH_CLOUD_AGENT_GATEWAY } from "@hx-aioa/protocol";
import { MOCK_NOW } from "../../core/projects-mock";

// &chat=busy (截图自检): 恒心的 Hark 接了网关账号且正在干活, 点右栏这一行弹出的临时对话里嵌着它的会话, 输入框上方是工作状态行
const MIN = 60_000;
const GW = PATH_CLOUD_AGENT_GATEWAY.replace("{id}", "gw_hark");
const SESSION = "c_main";
const LONG = "理解, 学的是「越刷越想看」的精髓, 不是照抄哪家。内容供给单写一节进同一个 issue: 推送 Agent 改成持续小批补货, 刷到底触发补货, 每条必须带封面或图。";
const MESSAGES = [
  { id: "m1", role: "user", text: "帮我看看信息流还有哪些地方不够好刷", blocks: [], createdAt: MOCK_NOW - 12 * MIN },
  { id: "m2", role: "assistant", text: LONG, blocks: [{ type: "markdown", text: LONG }], createdAt: MOCK_NOW - 10 * MIN },
  { id: "m3", role: "user", text: "我只是给你一个提案和方向, 不是说必须要去照抄。我要求你看的是主流, 要去学习精髓, 也就是怎么去吸引人的注意力。", blocks: [], createdAt: MOCK_NOW - 6 * MIN },
  { id: "m4", role: "assistant", text: LONG, blocks: [{ type: "markdown", text: LONG }], createdAt: MOCK_NOW - 4 * MIN },
  { id: "m5", role: "user", text: "继续, 把 Web 和手机效果图一起出了", blocks: [], createdAt: MOCK_NOW - MIN },
];
const ACCOUNTS = { groups: [{ id: "ungrouped", name: "未分组" }], accounts: [{ id: "acc_hark", email: "hark@example.com", name: "Hark", status: "online", groupId: "ungrouped", busy: true, activity: "正在调用工具: run_subagent", sessionTitle: "信息流" }] };
const PROJECTS = { projects: [{ id: SESSION, kind: "main", title: "", status: "working", activityAt: MOCK_NOW - MIN }] };
const RUNS = { runs: [{ messageId: "m5", accountId: "acc_hark", projectId: SESSION, text: "继续", at: MOCK_NOW - MIN, status: "running" }] };

export const AGENT_CHAT_SESSION = SESSION;

/** 只认网关 gw_hark 的账号, 会话, 消息与运行; 别的路径返回 undefined 交回调用方。 */
export function agentChatMock(path: string): unknown {
  if (!path.startsWith(GW)) return undefined;
  const p = path.slice(GW.length).split("?")[0]!;
  if (p === "/accounts") return ACCOUNTS;
  if (p === "/runs") return RUNS;
  if (p.endsWith("/projects")) return PROJECTS;
  if (p.includes("/messages")) return { messages: MESSAGES };
  return undefined;
}
