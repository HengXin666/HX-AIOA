import { checkPluginView, checkSlotView, LINT_RULES, lintPluginView, lintRuleOf, type LintRule, type PluginView, type SlotId } from "@hx-aioa/protocol";

/** 确有理由的豁免: 按规则 id 精确匹配, 必须写理由 (审查时看)。 */
export type LintWaiver = { rule: LintRule; why: string };

/**
 * 插件界面单测 (#214): 合法性 + 插槽子集 + 写法告警 (手搓检查) 全部当错误, 有就抛出, 信息里写明哪里该换成哪个节点。
 * 私有源与官方插件的 views 单测都要调用它 (test:private 与 check:kit 会查)。
 */
export function expectView(v: PluginView, opt: { slot?: SlotId; allow?: LintWaiver[] } = {}): void {
  for (const w of opt.allow ?? []) if (!Object.hasOwn(LINT_RULES, w.rule) || !w.why?.trim()) throw new Error(`expectView 的豁免要写已有的规则 id 与理由: ${JSON.stringify(w)}`);
  const allowed = new Set((opt.allow ?? []).map((w) => w.rule as string));
  const errs = checkPluginView(v);
  if (!errs.length && opt.slot) errs.push(...checkSlotView(opt.slot, v));
  if (!errs.length) errs.push(...lintPluginView(v).filter((w) => !allowed.has(lintRuleOf(w))));
  if (errs.length) throw new Error(`插件界面不过关 (${errs.length} 处):\n- ${errs.join("\n- ")}\n组件目录与写法见 docs/api/plugin-ui.md`);
}
