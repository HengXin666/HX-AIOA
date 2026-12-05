import type { PromptOption, TaskSnapshot } from "@hx-aioa/protocol";

// 任务选项 (TaskCard 与群聊审批卡共用, 纯逻辑, 自测 ui/chat/chat-tasks.check.ts)
export const ACT_APPROVE = "approve";
export const ACT_REJECT = "reject";
// Agent 没给选项时的默认 批准 / 拒绝
const DEFAULT_OPTIONS: PromptOption[] = [
  { id: ACT_APPROVE, label: "批准", style: "primary" },
  { id: ACT_REJECT, label: "拒绝" },
];

export const optionsOf = (t: TaskSnapshot): PromptOption[] => (t.prompt?.options.length ? t.prompt.options : DEFAULT_OPTIONS);
export const expiredOf = (t: TaskSnapshot, now = Date.now()): boolean => Boolean(t.prompt?.expired) || (t.prompt?.expires ?? Infinity) < now;

// 群聊审批卡的三类键 (对照安卓 chat/TaskWork.kt approval): 主键 "批准一次" (style primary, 没有就 approve), 拒绝常驻, 其余进 "更多" 且选了要二次确认
export type Choices = { once?: PromptOption; onceLabel: string; deny: PromptOption; more: PromptOption[] };
export function choicesOf(t: TaskSnapshot): Choices {
  const opts = optionsOf(t);
  const once = opts.find((o) => o.style === "primary") ?? opts.find((o) => o.id === ACT_APPROVE) ?? opts.find((o) => o.id !== ACT_REJECT);
  const deny = opts.find((o) => o.id === ACT_REJECT) ?? { id: ACT_REJECT, label: "拒绝" };
  return {
    once,
    onceLabel: !once ? "" : once.id === ACT_APPROVE ? "批准一次" : once.label,
    deny,
    more: opts.filter((o) => o !== once && o.id !== ACT_REJECT),
  };
}

// 提交: 默认选项映射成 approve / reject, Agent 自定义的一律 approve + option
export function actOf(option: PromptOption): { kind: typeof ACT_APPROVE | typeof ACT_REJECT; option?: string } {
  return option.id === ACT_APPROVE || option.id === ACT_REJECT ? { kind: option.id } : { kind: ACT_APPROVE, option: option.id };
}
