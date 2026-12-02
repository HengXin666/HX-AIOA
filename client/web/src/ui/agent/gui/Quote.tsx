import { Button } from "@hx/ui/ui/button";
import { MessageSquareQuote } from "lucide-react";
import { useEffect, useState, type RefObject } from "react";
import { useGui } from "./ctx";

const QUOTE_MAX = 4000;
const GAP = 6;

/** 选中的文字 -> Markdown 引用块 (每行加 "> "), 末尾空一行好接着写 */
export function quoteText(sel: string): string {
  const t = sel.trim().slice(0, QUOTE_MAX);
  return `${t.split("\n").map((l) => `> ${l}`.trimEnd()).join("\n")}\n\n`;
}

// 照 t3code AssistantSelectionToolbar: 在时间线里选中一段文字, 旁边出 "引用", 点了插进输入框
export function QuoteSelection({ root }: { root: RefObject<HTMLElement | null> }) {
  const { insert } = useGui();
  const [at, setAt] = useState<{ x: number; y: number; text: string } | null>(null);
  useEffect(() => {
    const check = () => {
      const s = document.getSelection();
      const el = root.current;
      if (!s || s.isCollapsed || !el || !s.rangeCount) return setAt(null);
      const r = s.getRangeAt(0);
      if (!el.contains(r.commonAncestorContainer) || (r.commonAncestorContainer as Element).closest?.("textarea, input")) return setAt(null);
      const text = s.toString();
      if (!text.trim()) return setAt(null);
      const b = r.getBoundingClientRect();
      setAt({ x: b.left + b.width / 2, y: b.top - GAP, text });
    };
    const up = () => setTimeout(check, 0);
    document.addEventListener("mouseup", up);
    document.addEventListener("keyup", up);
    return () => {
      document.removeEventListener("mouseup", up);
      document.removeEventListener("keyup", up);
    };
  }, [root]);
  if (!at) return null;
  return (
    <Button
      size="xs"
      variant="secondary"
      className="fixed z-50 -translate-x-1/2 -translate-y-full shadow-md"
      style={{ left: at.x, top: at.y }}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        insert(quoteText(at.text));
        document.getSelection()?.removeAllRanges();
        setAt(null);
      }}
    >
      <MessageSquareQuote />
      引用
    </Button>
  );
}
