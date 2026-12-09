import { CodeEditor, TEMPLATE_DECORATIONS } from "@hx/ui/ui/code-editor";
import { KitCopy } from "../kit/feedback";

// 提示词页的只读正文 (预览, 拼好的全文, 插件 prompt.md): HX-UI CodeEditor 只读形态 + 复制
export const PROMPT_LANG = "markdown";
export const PROMPT_DECOR = TEMPLATE_DECORATIONS;

export function PromptText({ text, label, maxLines = 16 }: { text: string; label: string; maxLines?: number }) {
  return (
    <div className="flex flex-col gap-1.5">
      <CodeEditor readOnly value={text} language={PROMPT_LANG} decorations={PROMPT_DECOR} wrap lineNumbers maxLines={maxLines} aria-label={label} />
      <span className="flex justify-end">
        <KitCopy value={text} label="复制" />
      </span>
    </div>
  );
}
