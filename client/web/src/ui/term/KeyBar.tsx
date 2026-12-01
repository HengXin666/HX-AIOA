import { Button } from "@hx/ui/ui/button";
import { useSyncExternalStore } from "react";
import { KEYS, mods } from "../../term/keys";

// 窄屏的常用按键行: 手机软键盘没有 Esc / Tab / Ctrl / 方向键; 按下不抢终端焦点, 软键盘不收起
export function KeyBar({ onKey }: { onKey: (seq: string) => void }) {
  useSyncExternalStore((fn) => mods.changed.on(fn), mods.key);
  return (
    <div role="toolbar" aria-label="常用按键" className="flex h-10 shrink-0 items-center gap-1 overflow-x-auto border-t bg-muted/40 px-1.5 [scrollbar-width:none]">
      {KEYS.map((k) => {
        const on = "mod" in k && mods[k.id];
        return (
          <Button
            key={k.id}
            size="sm"
            variant={on ? "default" : "outline"}
            aria-pressed={"mod" in k ? on : undefined}
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => ("mod" in k ? mods.toggle(k.id) : onKey(mods.apply(k.seq)))}
            className="min-w-10 shrink-0 px-2 font-mono"
          >
            {k.label}
          </Button>
        );
      })}
    </div>
  );
}
