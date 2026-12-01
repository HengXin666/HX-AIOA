import { checkPluginView, checkSlotView, lintPluginView, type PluginView, type SlotId } from "@hx-aioa/protocol";

/**
 * 插件界面单测 (#214): 合法性 + 插槽子集 + 写法告警 (手搓检查) 全部当错误, 有就抛出, 信息里写明哪里该换成哪个节点。
 * 私有源与官方插件的 views 单测都要调用它 (check:plugins 会查)。allowLint 只给确有理由的存量写法。
 */
export function expectView(v: PluginView, opt: { slot?: SlotId; allowLint?: string[] } = {}): void {
  const errs = checkPluginView(v);
  if (!errs.length && opt.slot) errs.push(...checkSlotView(opt.slot, v));
  if (!errs.length) errs.push(...lintPluginView(v).filter((w) => !(opt.allowLint ?? []).some((a) => w.includes(a))));
  if (errs.length) throw new Error(`插件界面不过关 (${errs.length} 处):\n- ${errs.join("\n- ")}\n组件目录与写法见 docs/api/plugin-ui.md`);
}
