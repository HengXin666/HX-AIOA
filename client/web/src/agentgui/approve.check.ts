// 审批卡文案 / 计划卡 / 换 Agent 的权限与强度 / 改动页刷新信号 / 模型选择器当前项 的自测:
// node --import tsx client/web/src/agentgui/approve.check.ts (不进应用包)
import { changeSignal } from "./changes-refresh";
import { activeOf, currentModelOf } from "./model-current";
import { pickerSections } from "./model-picks";
import { dedupeText, isPlanCard, optionZh, planActions, planBody, planTitle, sameAsTitle } from "./perm-text";
import type { Turn } from "./reduce";
import { effortValue, modeRank, safeMode } from "./switch-mode";
import type { Card } from "./types";

let n = 0;
function ok(cond: unknown, what: string): void {
  n++;
  if (!cond) throw new Error(`失败: ${what}`);
}

// 选项译名
ok(optionZh("Yes, and bypass permissions") === "开始实施, 跳过权限", "bypass");
ok(optionZh("Yes, auto-accept edits") === "开始实施, 自动接受改动", "auto-accept");
ok(optionZh("Yes, manually approve edits") === "开始实施, 改动逐个审批", "manual");
ok(optionZh("No, keep planning") === "继续修改计划", "keep planning");
ok(optionZh("Yes, clear context (12% used) and auto-accept edits") === "清空上下文后实施, 自动接受改动", "clear context");
ok(optionZh("Yes, and don't ask again for git status commands") === "允许, git status 命令以后不再问", "dont ask cmd");
ok(optionZh("Allow") === "允许一次" && optionZh("Reject") === "拒绝", "allow/reject");
ok(optionZh("总是允许") === "总是允许", "中文原样");

// 计划卡
const base: Card = {
  rid: "r1", sid: "s1", host: "h", agent: "Claude Code", title: "t", cwd: "~/x", at: 0,
  tool: { kind: "execute", title: "npm test", content: "npm test", locations: [] },
  goal: "", last: "", risk: "low", why: [], changed: 0,
  options: [{ optionId: "a", kind: "allow_once", name: "Allow" }, { optionId: "r", kind: "reject_once", name: "Reject" }],
};
ok(!isPlanCard(base), "命令卡不是计划卡");
ok(sameAsTitle(base), "标题即命令: 不重复代码块");
const plan: Card = {
  ...base,
  tool: { kind: "switch_mode", title: "Ready to code?", content: "# 计划 A\n\n1. 改\n\n# 计划 A\n\n1. 改", locations: [] },
  options: [
    { optionId: "bypassPermissions", kind: "allow_always", name: "Yes, and bypass permissions" },
    { optionId: "acceptEdits", kind: "allow_always", name: "Yes, auto-accept edits" },
    { optionId: "default", kind: "allow_once", name: "Yes, manually approve edits" },
    { optionId: "plan", kind: "reject_once", name: "No, keep planning" },
  ],
};
ok(isPlanCard(plan), "switch_mode 是计划卡");
ok(isPlanCard({ ...base, tool: { ...base.tool, kind: "other", title: "Approve Plan" } }), "OMP Approve Plan");
const md = dedupeText(plan.tool.content);
ok(md === "# 计划 A\n\n1. 改", `重复两份只留一份: ${JSON.stringify(md)}`);
ok(planTitle(md) === "计划 A" && planBody(md) === "1. 改", "标题与正文");
const pa = planActions(plan);
ok(pa.go?.optionId === "default", "开始实施 = 改动逐个审批");
ok(pa.refine?.optionId === "plan", "继续修改 = keep planning");
ok(pa.more.map((o) => o.optionId).join() === "bypassPermissions,acceptEdits", "其余允许项进菜单");

// 换 Agent: 绝不放宽
const codex = [{ value: "read-only", name: "Read-only" }, { value: "workspace-write", name: "Workspace access" }, { value: "agent-full-access", name: "Full access" }];
const claude = [{ value: "default", name: "Manual" }, { value: "acceptEdits", name: "Accept edits" }, { value: "plan", name: "Plan" }, { value: "bypassPermissions", name: "Bypass" }];
ok(safeMode(null, codex)?.value === "read-only", "没有当前模式取最严");
ok(safeMode({ value: "default", name: "Manual" }, codex)?.value === "read-only", "手动 -> 只读");
ok(safeMode({ value: "acceptEdits" }, codex)?.value === "workspace-write", "自动改文件 -> 工作区可写, 不到完全访问");
ok(safeMode({ value: "read-only" }, claude)?.value === "default", "只读 -> Claude 最严 (手动), 不是 plan / bypass");
ok(safeMode({ value: "weird" }, claude)?.value !== "bypassPermissions", "认不出时也不跳过权限");
ok(modeRank({ value: "agent-full-access" }) > modeRank({ value: "acceptEdits" }), "完全访问比自动改文件宽");

// 强度按档位名带过去
const thought = (vals: [string, string][]) => ({ source: "config" as const, id: "effort", name: "", current: vals[0]![0], choices: vals.map(([value, name]) => ({ value, name })) });
ok(effortValue(thought([["low", "Low"], ["medium", "Medium"], ["high", "High"]]), "high") === "high", "同档");
ok(effortValue(thought([["l", "Low"], ["h", "High"]]), "high") === "h", "按名字对档");
ok(effortValue(thought([["low", "Low"], ["high", "High"]]), "xhigh") === "high", "没有同档取不超过的最近一档");
ok(effortValue(thought([["medium", "M"], ["high", "H"]]), "low") === "medium", "都更高时取最低");
ok(effortValue(null, "high") === undefined, "没有强度选项");

// 改动页刷新信号
const tool = (kind: string, status: string) => ({ t: "tool" as const, key: kind + status, tool: { id: "x", kind, title: "", status, content: [], locations: [] } });
const turns = (running: boolean, items: Turn["items"]): Turn[] => [{ key: "t1", seq: 1, user: null, items, running }];
const s0 = changeSignal(turns(true, [tool("edit", "pending")]));
const s1 = changeSignal(turns(true, [tool("edit", "completed")]));
const s2 = changeSignal(turns(false, [tool("edit", "completed")]));
ok(s0 !== s1 && s1 !== s2, "改完文件 / 一轮结束都会变");
ok(changeSignal(turns(true, [tool("read", "completed")])) === s0, "只读工具不触发");

// 模型选择器当前项
const models = [{ id: "default", name: "Default (recommended)" }, { id: "numes-ai/deepseek/deepseek-v4.1-flash:free", name: "flash" }];
ok(currentModelOf(models, "numes-ai/deepseek/deepseek-v4.1-flash:free[1m]") === "numes-ai/deepseek/deepseek-v4.1-flash:free", "去 [1m] 后缀匹配");
ok(currentModelOf(models, "default") === "default", "精确");
const clients = [{ id: "claude", name: "Claude", models }];
const secs = pickerSections(clients, { tab: "claude", query: "", favs: [], recents: [] });
ok(activeOf(secs, "claude\tnumes-ai/deepseek/deepseek-v4.1-flash:free") === "all:claude|claude\tnumes-ai/deepseek/deepseek-v4.1-flash:free", "停在当前模型, 不是第一项");
ok(activeOf(secs, "claude\tnope") === "", "不在列表时交给 cmdk");

console.log(`approve.check: ${n} 项通过`);
