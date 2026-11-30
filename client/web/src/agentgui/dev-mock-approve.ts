import type { Card, SessionInfo } from "./types";

// 模拟探针的计划审批: 消息里带 "计划" 时, 这一轮的审批换成 Claude Code ExitPlanMode 那样的计划卡 (选项名原样英文, 界面负责译)
const PLAN = `# 头像上传进度: 实施计划

1. **CountingBody**: 包一层请求体, 每写 2% 回调一次进度。
2. **TransferService**: 前台服务承接上传, 切后台不被杀。
3. 进度回到界面: \`AvatarUploads\` 订阅服务的进度流。

## 验证

- 单测: \`AvatarUploadsTest\`, \`CountingBodyTest\`
- 真机: 上传 20 MB 图片时切后台, 回来进度连续`;

export const wantsPlan = (prompt: unknown): boolean =>
  Array.isArray(prompt) && prompt.some((b) => typeof (b as { text?: unknown })?.text === "string" && (b as { text: string }).text.includes("计划"));

/** 计划时的工具调用 (时间线里那一项) */
export const planTool = (id: string) => ({ sessionUpdate: "tool_call", toolCallId: id, title: "Ready to code?", kind: "switch_mode", status: "pending", rawInput: { plan: PLAN } });

/** 把普通的命令审批卡换成计划审批卡; 风险按真探针对 switch_mode 的默认 (低), 本轮没改文件 */
export function planCard(base: Card): Card {
  return {
    ...base,
    tool: { kind: "switch_mode", title: "Ready to code?", content: PLAN, locations: [] },
    risk: "low",
    why: [],
    changed: 0,
    options: [
      { optionId: "bypassPermissions", kind: "allow_always", name: "Yes, and bypass permissions" },
      { optionId: "acceptEdits", kind: "allow_always", name: "Yes, auto-accept edits" },
      { optionId: "default", kind: "allow_once", name: "Yes, manually approve edits" },
      { optionId: "plan", kind: "reject_once", name: "No, keep planning" },
    ],
  };
}

// 自测用: 记下模拟探针收到的 hx 调用次数与最后一次参数 (window.__agmock), playwright 里读
type Seen = { calls: Record<string, number>; last: Record<string, unknown> };
export function mockSeen(m: string, p: unknown): void {
  const w = window as unknown as { __agmock?: Seen };
  const s = (w.__agmock ??= { calls: {}, last: {} });
  s.calls[m] = (s.calls[m] ?? 0) + 1;
  s.last[m] = p;
}

type Opt = { id: string; category?: string; currentValue: string };
/** session/switch: 换成目标 Agent 的模式与配置, 带上请求里的模型 / 模式 / 配置 */
export function mockSwitch(s: SessionInfo, p: Record<string, unknown>, o: { agent: string; modes: { currentModeId: string; availableModes: unknown[] }; config: Opt[] }): void {
  const config = (p.config ?? {}) as Record<string, string>;
  const mode = typeof p.mode === "string" ? p.mode : undefined;
  s.instance = String(p.instance);
  s.agent = o.agent;
  s.modes = { ...o.modes, currentModeId: mode ?? o.modes.currentModeId } as SessionInfo["modes"];
  s.configOptions = o.config.map((c) => ({ ...c, currentValue: config[c.id] ?? (c.category === "model" && typeof p.model === "string" ? p.model : c.currentValue) }));
  s.updated = Date.now();
}
