import { writeFileSync } from "node:fs";
import { connBlock } from "../server/src/hxoa/activity-view";
import type { HxoaActivity, HxoaAgentActivity } from "@hx-aioa/protocol";
// #879 验收截图的同一份假数据: 5 个在跑的 Agent, 活动页由服务端 connBlock 真画法生成; Web harness 与安卓截图共用
// 重生成: cd server && node --import tsx ../tools/gen-step-shot.ts
const now = 1765500000000;
const iso = (m: number) => new Date(now - m * 60000).toISOString();
type A = { id: string; label: string; agent: string; issue: number; title: string; steps: string[]; done: number; ckpt: [string, string]; run?: string };
const AGENTS: A[] = [
  { id: "a1", label: "进度开发-青栀", agent: "Hark", issue: 879, title: "工作中进度要写步骤名", steps: ["核对数据缺口", "协议统一步骤名口径", "服务端补回步骤名", "Web 各入口同口径", "安卓移植同口径", "hxoad 心跳带步骤名", "合入部署并截图"], done: 6, ckpt: ["verify", "工作中弹层与活动页并排截图"] },
  { id: "a2", label: "插件市场-云栖", agent: "Codex", issue: 1105, title: "插件首页卡片对齐 Kit", steps: ["抽取插件首页卡片", "对齐插件首页呈现", "补暗色截图", "提 PR"], done: 1, ckpt: ["impl", "卡片换成 KitEntityCard"] },
  { id: "a3", label: "知识库-墨竹", agent: "Claude", issue: 1098, title: "知识库正文目录", steps: ["抽取正文二级标题", "目录跟随滚动", "安卓同步", "截图验收"], done: 0, ckpt: ["research", "读 markdown 渲染管线"] },
  { id: "a4", label: "推送链路-白露", agent: "Codex", issue: 1043, title: "唤醒路径压额度", steps: ["列出整表扫点位", "改成按索引取", "补基准表", "跑压测", "提 PR"], done: 3, ckpt: ["test", "跑唤醒压测"] },
  { id: "a5", label: "待办看板-秋棠", agent: "Grok", issue: 1100, title: "待办先后依赖", steps: ["依赖字段进协议", "看板画依赖线", "接下来视图", "安卓本地缓存", "Web 缓存先画", "提 PR"], done: 4, ckpt: ["impl", "IndexedDB 先画再拉"] },
];
const agents: HxoaAgentActivity[] = AGENTS.map((a, i) => ({
  id: `t${i}:${a.id}`, ws: "HX-AIOA", home: false, tok: `t${i}`, label: a.label, agent: a.agent, state: "working",
  plan: { steps: a.steps, done: a.done, at: iso(20) } as never,
  ckpt: { phase: a.ckpt[0], decision: a.ckpt[1], at: iso(2) } as never,
  ops: 40 + i * 7, writes: 6 + i, files: [], repos: ["HX-AIOA"], started: iso(60 + i * 5), last: iso(1),
  recent: [], spark: [], ckpts: 3 + i, fails: 0, attention: [],
}));
const act: HxoaActivity = { now: new Date(now).toISOString(), agents };
const nodes = connBlock({ c: { id: "c1", name: "hx-arch", kind: "admin", watch: true }, act, seen: new Map(agents.map((a) => [a.id, { at: now, ckpts: a.ckpts, fails: 0, writes: a.writes } as never])) }, now, false);
// 心跳里的 step_title 用 hxoad 新版的形状: 第几步 + 当前步骤名
const progress = AGENTS.map((a) => ({ id: `ctx:${a.id}`, name: a.label, progress: { issue: a.issue, title: a.title, url: `https://github.com/HengXin666/HX-AIOA/issues/${a.issue}`, state: "working", step: { done: a.done, total: a.steps.length, title: a.steps[a.done] }, ckpt: { phase: a.ckpt[0], text: a.ckpt[1], at: now - 120000 }, at: now - 60000 } }));
writeFileSync(new URL("../protocol/fixtures/progress-card/step-shot.json", import.meta.url), `${JSON.stringify({ now, view: { v: 1, nodes }, progress }, null, 1)}\n`);
console.log("ok");
