import { PATH_FLOWS, type CtxChatBots, type FlowGraph, type FlowItem, type FlowRun } from "@hx-aioa/protocol";
import { MOCK_ME, MOCK_NOW } from "../../core/projects-mock";

// dev 截图用 (?mock=settings&hash=%23/me/workflows 或 %23/me/workflows/fl_demo&runs=1, 群资料 %23/chat/1101/info/workflows): 需求例子 "调研 → 开发 → 发到群"
const CH = "1101";
const MIN = 60_000;
const GRAPH: FlowGraph = {
  nodes: [
    { id: "trigger", type: "wf.trigger", x: 0, y: 40, values: { mode: "manual" } },
    { id: "a", type: "wf.agent", x: 260, y: 40, title: "调研", values: { agent: "h1", prompt: "调研这个需求, 列出要改的地方:\n{{触发}}", session: "fresh" } },
    { id: "b", type: "wf.agent", x: 520, y: 40, title: "开发", values: { agent: "c1", prompt: "按下面的调研开发并提 PR:\n{{输入}}", session: "resume" } },
    { id: "p", type: "wf.post", x: 780, y: 40, title: "总结", values: { text: "总结: {{输入}}" } },
  ],
  edges: [
    { id: "e1", from: { node: "trigger", pin: "then" }, to: { node: "a", pin: "in" } },
    { id: "e2", from: { node: "a", pin: "then" }, to: { node: "b", pin: "in" } },
    { id: "e3", from: { node: "b", pin: "then" }, to: { node: "p", pin: "in" } },
  ],
};
const base = { channel: CH, owner: MOCK_ME, graph: GRAPH, created: MOCK_NOW - 3 * 86_400_000, updated: MOCK_NOW - 3600_000, canEdit: true };
const RUNS: FlowRun[] = [
  {
    id: "fr_2",
    flow: "fl_demo",
    name: "需求到 PR",
    channel: CH,
    trigger: { mode: "manual", text: "列表页加暗色主题", by: MOCK_ME },
    state: "running",
    loops: {},
    at: MOCK_NOW - 6 * MIN,
    steps: [
      { node: "a", kind: "agent", title: "调研", state: "done", at: MOCK_NOW - 6 * MIN, end: MOCK_NOW - 4 * MIN, agent: "h1", seq: 301, exit: "then", output: "要改三处: 列表底色, 卡片边框, 分割线; 令牌都有现成的" },
      { node: "b", kind: "agent", title: "开发", state: "running", at: MOCK_NOW - 4 * MIN, agent: "c1", seq: 305 },
    ],
  },
  {
    id: "fr_1",
    flow: "fl_demo",
    name: "需求到 PR",
    channel: CH,
    trigger: { mode: "manual", text: "登录页文案", by: MOCK_ME },
    state: "failed",
    loops: {},
    at: MOCK_NOW - 86_400_000,
    end: MOCK_NOW - 86_400_000 + 3 * MIN,
    note: "「开发」: Agent 这一回合出错或没有回复",
    steps: [
      { node: "a", kind: "agent", title: "调研", state: "done", at: MOCK_NOW - 86_400_000, end: MOCK_NOW - 86_400_000 + MIN, agent: "h1", seq: 201, output: "只改一句" },
      { node: "b", kind: "agent", title: "开发", state: "failed", at: MOCK_NOW - 86_400_000 + MIN, end: MOCK_NOW - 86_400_000 + 3 * MIN, agent: "c1", seq: 205, note: "Agent 这一回合出错或没有回复" },
    ],
  },
];
const FLOWS: FlowItem[] = [
  { ...base, id: "fl_demo", name: "需求到 PR", enabled: true, trigger: "manual", last: { id: "fr_2", state: "running", at: RUNS[0]!.at } },
  { ...base, id: "fl_kw", name: "日报汇总", enabled: false, trigger: "keyword", keyword: "日报", updated: MOCK_NOW - 86_400_000, last: { id: "fr_k", state: "done", at: MOCK_NOW - 86_400_000, end: MOCK_NOW - 86_400_000 + 2 * MIN } },
];
const face = { product: "hark" as const };
const BOTS: CtxChatBots = {
  bots: [
    { id: "ctx:h1", name: "恒心的 Hark", label: "Hark", kind: "cloud-user", product: "hark", face, issuer: { id: MOCK_ME, name: "恒心" }, canMention: true, joined: true, mode: "bridge" },
    { id: "ctx:c1", name: "Claude Code", label: "Claude Code", kind: "cloud-user", face: {}, issuer: { id: MOCK_ME, name: "恒心" }, canMention: true, joined: true, mode: "bridge" },
  ],
  polls: [],
  featured: [],
  templates: [],
} as unknown as CtxChatBots;

/** 工作流接口的假数据; 不是这些路径返回 undefined。 */
export function flowsRoute(path: string): unknown {
  if (path === PATH_FLOWS) return { flows: FLOWS };
  const id = path.startsWith(`${PATH_FLOWS}/`) ? path.slice(PATH_FLOWS.length + 1) : "";
  const f = FLOWS.find((x) => x.id === id);
  if (f) return { flow: f, runs: f.id === "fl_demo" ? RUNS : [] };
  if (path === `/api/v1/chats/${CH}/ctx`) return BOTS;
  return undefined;
}
