import { Button } from "@hx/ui/ui/button";
import { CodeEditor, TEMPLATE_DECORATIONS } from "@hx/ui/ui/code-editor";
import { copyToClipboard } from "@hx/ui/ui/copy-field";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import { errText } from "./parts";

// 提示词页的只读正文 (预览, 拼好的全文, 插件 prompt.md): HX-UI CodeEditor 只读形态 + 复制
export const PROMPT_LANG = "markdown";
export const PROMPT_DECOR = TEMPLATE_DECORATIONS;

export function PromptText({ text, label, maxLines = 16 }: { text: string; label: string; maxLines?: number }) {
  const copy = () => copyToClipboard(text).then(() => toast.success("已复制"), (e: unknown) => toast.error(errText(e)));
  return (
    <div className="flex flex-col gap-1.5">
      <CodeEditor readOnly value={text} language={PROMPT_LANG} decorations={PROMPT_DECOR} wrap lineNumbers maxLines={maxLines} aria-label={label} />
      <span className="flex justify-end">
        <Button size="sm" variant="ghost" onClick={() => void copy()}>
          <Copy />
          复制
        </Button>
      </span>
    </div>
  );
}
