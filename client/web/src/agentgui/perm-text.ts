import type { Card, PermOption } from "./types";

// 审批卡的文案与计划卡识别 (对齐 t3code ComposerPendingApprovalActions / ProposedPlanCard)
// Agent 给的选项名多是英文 (claude-agent-acp: "Yes, and bypass permissions" 等), 界面一律译成中文
export const TXT_PLAN_GO = "开始实施";
export const TXT_PLAN_REFINE = "继续修改";

// 按顺序匹配, 第一条命中的生效; $1 是英文里带的对象 (命令名, 路径, 主机)
const OPTION_ZH: [RegExp, string][] = [
  // codex-acp: "Yes, proceed" / "Yes, and don't ask again for commands that start with `touch x`" / "No, and tell Codex what to do differently"
  [/^yes,? proceed$/i, "允许一次"],
  [/^yes,? and don't ask again for commands that start with `?(.+?)`?$/i, '允许, 以 "$1" 开头的命令以后不再问'],
  [/^yes,? and don't ask again for this command$/i, "允许, 这条命令以后不再问"],
  [/^yes,? and don't ask again(?: for this session)?$/i, "允许, 本会话内不再问"],
  [/^yes,? for (?:this|the) session$/i, "本会话内总是允许"],
  [/^no,? and tell .+? what to do differently$/i, "拒绝并说明"],
  [/^yes,? clear context.*?and use auto mode$/i, "清空上下文后实施, 用自动模式"],
  [/^yes,? clear context.*?and bypass permissions$/i, "清空上下文后实施, 跳过权限"],
  [/^yes,? clear context.*?and auto-accept edits$/i, "清空上下文后实施, 自动接受改动"],
  [/^yes,? and use auto mode$/i, "开始实施, 用自动模式"],
  [/^yes,? and bypass permissions$/i, "开始实施, 跳过权限"],
  [/^yes,? (and )?auto-accept edits$/i, "开始实施, 自动接受改动"],
  [/^yes,? (and )?manually approve edits$/i, "开始实施, 改动逐个审批"],
  [/^no,? keep planning$/i, "继续修改计划"],
  [/^approve plan$/i, TXT_PLAN_GO],
  [/^(reject|revise) plan$/i, TXT_PLAN_REFINE],
  [/^yes,? and don't ask again for (.+) commands$/i, "允许, $1 命令以后不再问"],
  [/^yes,? and don't ask again for (.+)$/i, "允许, $1 以后不再问"],
  [/^yes,? and always allow access to (.+) from this project$/i, "允许, 这个项目以后都可访问 $1"],
  [/^yes,? and allow claude to edit its own settings for this session$/i, "允许, 本会话内可改自己的设置"],
  [/^yes,? and (allow .+)$/i, "允许 ($1)"],
  [/^(yes|allow|allow once|approve|accept)$/i, "允许一次"],
  [/^(always allow|allow always|yes,? always|always)$/i, "总是允许"],
  [/^always allow (this )?session$/i, "本会话内总是允许"],
  [/^(no|reject|deny|decline)$/i, "拒绝"],
  [/^cancel$/i, "取消"],
];

/** 选项的中文名: 认得的英文换成中文, 已是中文或认不出的照原样 */
export function optionZh(name: string): string {
  const s = name.trim();
  for (const [re, zh] of OPTION_ZH) if (re.test(s)) return s.replace(re, zh);
  return s;
}

/** 计划审批 (Claude Code 的 ExitPlanMode "Ready to code?", OMP 的 Approve Plan 等): 用计划卡显示 */
export function isPlanCard(c: Card): boolean {
  if (c.tool.kind === "switch_mode") return true;
  if (/ready to code|approve plan|exit ?plan ?mode|^plan$/i.test(c.tool.title)) return true;
  return c.options.some((o) => /keep planning|approve plan/i.test(o.name));
}

/** 去掉连着重复的两份 (探针把 rawInput.plan 与 content 都拼进来时) */
export function dedupeText(s: string): string {
  const t = s.trim();
  for (const sep of ["\n\n", "\n"]) {
    const half = (t.length - sep.length) / 2;
    if (Number.isInteger(half) && half > 0 && t.slice(0, half) === t.slice(half + sep.length) && t.slice(half, half + sep.length) === sep) return t.slice(0, half);
  }
  return t;
}

/** 计划标题: 第一个 markdown 标题, 没有就 "计划" */
export function planTitle(md: string): string {
  const h = /^#{1,6}\s+(.+?)\s*#*\s*$/m.exec(md);
  return h?.[1]?.trim() || "计划";
}

/** 显示用正文: 去掉已作为标题显示的第一个标题行 */
export function planBody(md: string): string {
  return md.replace(/^\s*#{1,6}\s+.+\n?/, "").trim();
}

export type PlanActions = { go?: PermOption; more: PermOption[]; refine?: PermOption };

// "开始实施" 取最稳的那项 (allow_once: 改动逐个审批), 其余允许项 (自动接受, 跳过权限) 放 "更多"; "继续修改" = 拒绝项
export function planActions(c: Card): PlanActions {
  const allows = c.options.filter((o) => o.kind.startsWith("allow"));
  const go = allows.find((o) => o.kind === "allow_once") ?? allows[allows.length - 1];
  return { go, more: allows.filter((o) => o !== go), refine: c.options.find((o) => o.kind.startsWith("reject")) };
}

/** 命令类卡: 标题就是命令本身时不再重复放代码块 */
export function sameAsTitle(c: Card): boolean {
  const a = c.tool.title.trim();
  const b = c.tool.content.trim();
  return Boolean(a && b) && (a === b || a.replace(/^`|`$/g, "") === b);
}

// 审批等待中, 输入框与卡片上说的同一件事
export const TXT_TYPE_QUEUES = "输入框照常可打字, 回车排在这一轮之后发出, 不影响审批";
export const TXT_WAIT_PLACEHOLDER = "等你审批中; 这里打的话会排在这一轮之后发出";
