import { Button } from "@hx/ui/ui/button";
import { Input } from "@hx/ui/ui/input";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { TermEngine } from "../../term/engine";

// 终端内查找: Ctrl+Shift+F 打开, 回车下一个, Shift+回车上一个, Esc 关闭并回到终端
export function FindBar({ engine, onClose }: { engine: TermEngine | null; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [miss, setMiss] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  useEffect(() => () => engine?.clearFind(), [engine]);

  const find = (back = false) => {
    if (!engine || !q) return;
    setMiss(!engine.find(q, back));
  };
  const close = () => {
    engine?.clearFind();
    onClose();
    engine?.focus();
  };

  return (
    <div role="search" className="absolute top-2 right-3 z-10 flex items-center gap-1 rounded-md border bg-background/95 p-1 shadow-sm backdrop-blur">
      <Input
        ref={input}
        value={q}
        onChange={(e) => (setQ(e.target.value), setMiss(false))}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.preventDefault(), find(e.shiftKey));
          else if (e.key === "Escape") (e.preventDefault(), close());
        }}
        placeholder="查找"
        aria-label="在终端中查找"
        className={`h-7 w-48 text-xs ${miss ? "border-destructive" : ""}`}
      />
      {miss && <span className="px-1 text-xs whitespace-nowrap text-muted-foreground">无结果</span>}
      <Button size="icon-sm" variant="ghost" aria-label="上一个" title="上一个 (Shift+回车)" disabled={!q} onClick={() => find(true)}>
        <ChevronUp />
      </Button>
      <Button size="icon-sm" variant="ghost" aria-label="下一个" title="下一个 (回车)" disabled={!q} onClick={() => find()}>
        <ChevronDown />
      </Button>
      <Button size="icon-sm" variant="ghost" aria-label="关闭查找" title="关闭 (Esc)" onClick={close}>
        <X />
      </Button>
    </div>
  );
}
