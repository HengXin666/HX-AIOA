import type { AgentModelOption } from "@hx/ui/agent";
import type { PickSection } from "./model-picks";

// 模型选择器打开时的当前项 (照 t3code ModelPickerContent: 打开即停在当前模型并打勾)

// 去掉 "[1m]" 这类上下文后缀与大小写, 用来宽松比较模型 id
const bare = (s: string): string => s.replace(/\[[^\]]*\]$/, "").trim().toLowerCase();

/** 当前模型在列表里的 id: 先精确, 再按去后缀的 id, 再按名字; 都没有照原样返回 */
export function currentModelOf(models: readonly AgentModelOption[], cur: string): string {
  if (models.some((m) => m.id === cur)) return cur;
  const b = bare(cur);
  return (models.find((m) => bare(m.id) === b) ?? models.find((m) => (m.name ?? "").trim().toLowerCase() === b))?.id ?? cur;
}

/** cmdk 的选中值: 当前模型所在的第一行 ("分组|key"); 不在列表里时为空 (cmdk 取第一项) */
export function activeOf(sections: readonly PickSection[], curKey: string): string {
  for (const s of sections) if (s.rows.some((r) => r.key === curKey)) return `${s.id}|${curKey}`;
  return "";
}
