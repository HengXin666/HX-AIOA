// 就地编辑的提交规则 (#535), 两端同一套 (安卓 KitInlineEdit.kt 的 inlineCommit): 去首尾空白; 没变 = 取消; 空 = 取消 (可清空的字段如群公告除外); 校验不过留在编辑里报原因
export const NAME_MAX = 80;

export type InlineCommit = { kind: "cancel" } | { kind: "error"; text: string } | { kind: "save"; value: string };

export function inlineCommit(draft: string, value: string, validate?: (v: string) => string | null | undefined, allowEmpty = false): InlineCommit {
  const v = draft.trim();
  if (v === value.trim() || (!v && !allowEmpty)) return { kind: "cancel" };
  const bad = validate?.(v);
  return bad ? { kind: "error", text: bad } : { kind: "save", value: v };
}

export const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));
