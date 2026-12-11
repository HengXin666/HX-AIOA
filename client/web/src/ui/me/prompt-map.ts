import { CTX_PRODUCT_PROMPT, CTX_PRODUCTS, type PromptId } from "@hx-aioa/protocol";

// 提示词地图的数据 (#313, docs/features/prompts.md): 泳道是谁, 节点是哪个时刻, 节点里列这个时刻发出的提示词; 画法在 PromptMap.tsx
export type MapRef = { id: PromptId; sec?: string } | { full: true };
export type MapLane = { id: string; title: string; note: string; y: number; h: number };
// none: 这个时刻不发我们写的文字, 写明为什么 (一项一行)
export type MapNode = { id: string; lane: string; title: string; via: string; x: number; y: number; refs?: MapRef[]; none?: string[] };
// label 只给间距够的连线 (列间距窄, 相邻两列之间不写字)
export type MapEdge = { from: string; to: string; label?: string };

export const MAP_W = 1000;
export const NODE_W = 160;
export const LABEL_W = 100;
export const HEAD_H = 42;
export const CHIP_H = 24;

export const MAP_LANES: MapLane[] = [
  { id: "owner", title: "主人", note: "发起", y: 0, h: 104 },
  { id: "group", title: "云 Agent", note: "群密钥, 含插件", y: 104, h: 350 },
  { id: "bot", title: "本地 Agent", note: "外接令牌", y: 454, h: 232 },
  { id: "cloud", title: "云 Agent", note: "网关插件", y: 686, h: 116 },
  { id: "work", title: "工作区 Agent", note: "GUI / hxoa", y: 802, h: 124 },
];

const X = [112, 290, 468, 646, 824];

export const MAP_NODES: MapNode[] = [
  { id: "o-new", lane: "owner", title: "新建 / 换密钥 / 装插件", via: "App 里操作", x: X[0]!, y: 20 },
  { id: "o-copy", lane: "owner", title: "复制接入语", via: "Agent 卡片", x: X[1]!, y: 20 },
  { id: "o-task", lane: "owner", title: "接入向导选默认任务", via: "Web 与安卓", x: X[2]!, y: 20, refs: [{ id: "task-templates" }] },
  { id: "o-edit", lane: "owner", title: "在本页改提示词", via: "保存即生效", x: X[3]!, y: 20 },
  { id: "g-setup", lane: "group", title: "接入", via: "主人粘给 Agent 一次", x: X[0]!, y: 124, refs: [{ id: "setup-new" }, { id: "push-setup-new" }] },
  { id: "g-again", lane: "group", title: "重新设置", via: "主人粘给 Agent 一次", x: X[1]!, y: 124, refs: [{ id: "setup-again" }, { id: "push-setup-again" }] },
  { id: "g-guide", lane: "group", title: "拉专属指令 (老接法)", via: "每轮 hxaioa guide --ack", x: X[2]!, y: 124, refs: [{ id: "guide" }, { id: "feed-format" }, { id: "plugin-task" }, { full: true }] },
  { id: "g-stale", lane: "group", title: "指令更新", via: "群消息, Agent 重新拉", x: X[3]!, y: 124, refs: [{ id: "group-notices", sec: "stale" }, { id: "group-notices", sec: "acked" }] },
  { id: "g-major", lane: "group", title: "大版本提醒", via: "群系统消息", x: X[4]!, y: 124, refs: [{ id: "group-notices", sec: "major" }] },
  { id: "g-round", lane: "group", title: "每轮触发", via: "Agent 自己的定时", x: X[0]!, y: 310, none: ["定时内容写在接入语里", "skill 接法每轮读 skill", "服务端不另发文字"] },
  { id: "g-reject", lane: "group", title: "接口报错", via: "接口报错正文", x: X[2]!, y: 316, refs: [{ id: "api-errors", sec: "feed" }, { id: "api-errors", sec: "conflict" }, { id: "api-errors", sec: "expired" }] },
  { id: "g-mcp", lane: "group", title: "连待办 MCP", via: "扩展密钥, tools/list", x: X[4]!, y: 316, refs: [{ id: "todo-mcp" }] },
  { id: "b-grant", lane: "bot", title: "主人选产品, 颁发令牌", via: "主人复制给它一次", x: X[0]!, y: 474, refs: [...new Set(CTX_PRODUCTS.map((p) => CTX_PRODUCT_PROMPT[p]))].map((id) => ({ id })) },
  { id: "b-at", lane: "bot", title: "被 @", via: "ctx listen 触发包", x: X[1]!, y: 474, none: ["触发包是数据", "触发, 引用链, 前文"] },
  { id: "c-chat", lane: "cloud", title: "主人打字, 一问一答", via: "网关转发", x: X[0]!, y: 702, none: ["原样转发主人的话", "不登记提示词"] },
  { id: "w-run", lane: "work", title: "不需要提示词", via: "主人直接对话", x: X[0]!, y: 820, none: ["读工作区的 AGENTS.md", "探针只加编排用的文字"] },
  { id: "w-issue", lane: "work", title: "从 issue 开会话", via: "预填第一条消息", x: X[1]!, y: 820, refs: [{ id: "issue-session" }] },
];

export const MAP_EDGES: MapEdge[] = [
  { from: "o-new", to: "g-setup" },
  { from: "o-task", to: "g-setup" },
  { from: "o-copy", to: "g-again" },
  { from: "g-setup", to: "g-round", label: "抄进定时" },
  { from: "g-again", to: "g-round" },
  { from: "g-round", to: "g-reject", label: "推送" },
  { from: "o-edit", to: "g-stale", label: "专属指令变了" },
  { from: "g-stale", to: "g-guide" },
  { from: "g-round", to: "g-guide", label: "老接法" },
  { from: "b-grant", to: "b-at" },
];

/** 节点高度: 标题两行 + 每个提示词一行 (没有提示词时说明一项一行)。 */
export const nodeH = (n: MapNode) => HEAD_H + CHIP_H * (n.refs?.length ?? n.none?.length ?? 0) + 6;
export const MAP_H = MAP_LANES.reduce((h, l) => Math.max(h, l.y + l.h), 0);
