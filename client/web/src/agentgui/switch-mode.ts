import type { ReasoningEffort } from "@hx/ui/agent";
import type { Choice, Picker } from "./options";

// 会话中途换 Agent 时带过去的权限模式与推理强度
// 权限模式: 同 id 或同中文名的照搬; 没有时绝不放宽 —— 取目标里不比现在宽的最宽一档, 都比现在宽 (或认不出现在的) 就取最严的一档

// 宽严档: 数越小越严; 认不出的按 "比自动宽, 比跳过权限严" 算
const RANK: Record<string, number> = {
  "read-only": 0,
  "default:Manual": 1,
  default: 1,
  dontAsk: 1,
  plan: 2,
  auto: 3,
  agent: 3,
  acceptEdits: 4,
  "workspace-write": 4,
  bypassPermissions: 9,
  "agent-full-access": 9,
  "danger-full-access": 9,
};
const UNKNOWN_RANK = 5;

export function modeRank(c: { value: string; name?: string }): number {
  return RANK[`${c.value}:${c.name ?? ""}`] ?? RANK[c.value] ?? (/full|bypass|yolo|danger/i.test(`${c.value} ${c.name ?? ""}`) ? 9 : /read.?only/i.test(c.value) ? 0 : UNKNOWN_RANK);
}

/** 目标 Agent 上不放宽权限的模式; cur 为空 (现在没有模式) 时取最严 */
export function safeMode(cur: { value: string; name?: string } | null, choices: readonly Choice[]): Choice | undefined {
  if (!choices.length) return undefined;
  const ranked = [...choices].sort((a, b) => modeRank(a) - modeRank(b));
  const strictest = ranked[0];
  if (!cur) return strictest;
  const r = modeRank(cur);
  const notWider = ranked.filter((c) => modeRank(c) <= r);
  return notWider[notWider.length - 1] ?? strictest;
}

// 同 HX-UI 的 EFFORT_ORDER (只引类型, 自测不必加载组件库)
const EFFORT_ORDER: readonly ReasoningEffort[] = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];
const KNOWN = new Set<string>(EFFORT_ORDER);
/** 一个推理强度选项对应的档位: 先看 id, 再看名字 (Codex 用 "High" 这样的名字) */
export function effortLevel(c: Choice): ReasoningEffort | undefined {
  for (const s of [c.value, c.name]) {
    const v = s.trim().toLowerCase();
    if (KNOWN.has(v)) return v as ReasoningEffort;
  }
  return undefined;
}

/** 把档位换成目标 Agent 的选项 id: 同档优先, 没有同档就取不超过它的最近一档, 再没有取最低一档 */
export function effortValue(p: Picker | null, effort: ReasoningEffort | undefined): string | undefined {
  if (!p || !effort) return undefined;
  const levels = p.choices.map((c) => ({ c, l: effortLevel(c) })).filter((x): x is { c: Choice; l: ReasoningEffort } => x.l !== undefined);
  if (!levels.length) return undefined;
  const want = EFFORT_ORDER.indexOf(effort);
  const hit = levels.find((x) => x.l === effort);
  if (hit) return hit.c.value;
  const below = levels.filter((x) => EFFORT_ORDER.indexOf(x.l) < want).sort((a, b) => EFFORT_ORDER.indexOf(b.l) - EFFORT_ORDER.indexOf(a.l));
  return (below[0] ?? levels.sort((a, b) => EFFORT_ORDER.indexOf(a.l) - EFFORT_ORDER.indexOf(b.l))[0])?.c.value;
}
