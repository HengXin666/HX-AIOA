import type { DkContainer } from "@hx-aioa/protocol";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@hx/ui/ui/dialog";
import { useEffect, useRef, useState } from "react";
import { DK_LOG_TAIL } from "@hx-aioa/protocol";
import { createEngine } from "../../term/engine";
import type { Tab } from "../../term/tabs";

const LOG_FONT = 12;

// 容器日志 (#206): 最近 DK_LOG_TAIL 行后一直跟随; 用终端同一个引擎显示, 颜色 (ANSI) 原样, 只读
export function DockerLogs({ tab, c, onClose }: { tab: Tab; c: DkContainer; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [note, setNote] = useState("加载中");
  useEffect(() => {
    let dead = false;
    const cleanup: (() => void)[] = [];
    void (async () => {
      // 等弹窗动画把容器撑开再建, 否则量不到尺寸
      await new Promise((r) => requestAnimationFrame(r));
      if (dead || !box.current) return;
      const e = await createEngine(box.current, { fontSize: LOG_FONT });
      if (dead) return e.dispose();
      cleanup.push(() => e.dispose());
      const ro = new ResizeObserver(() => e.fit());
      ro.observe(box.current);
      cleanup.push(() => ro.disconnect());
      try {
        const f = await tab.dk.logs(
          c.id,
          DK_LOG_TAIL,
          (b) => e.write(fixNewlines(b)),
          (why) => setNote(why),
        );
        if (dead) return f.stop();
        cleanup.push(() => f.stop());
        setNote("跟随中");
      } catch (x) {
        setNote((x as Error).message);
      }
    })();
    return () => {
      dead = true;
      for (const f of cleanup.reverse()) f();
    };
  }, [tab, c.id]);
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="flex h-[80vh] max-w-[min(1100px,92vw)] flex-col gap-2 sm:max-w-[min(1100px,92vw)]">
        <DialogHeader>
          <DialogTitle className="font-mono text-sm">{c.name} 的日志</DialogTitle>
          <DialogDescription>
            {c.image} · 最近 {DK_LOG_TAIL} 行 · {note}
          </DialogDescription>
        </DialogHeader>
        <div ref={box} className="min-h-0 flex-1 rounded-md border bg-background p-1" />
      </DialogContent>
    </Dialog>
  );
}

// 容器日志只有 \n, 终端要 \r\n 才回到行首
function fixNewlines(b: Uint8Array): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < b.length; i++) {
    if (b[i] === 10 && b[i - 1] !== 13) out.push(13);
    out.push(b[i]!);
  }
  return Uint8Array.from(out);
}
