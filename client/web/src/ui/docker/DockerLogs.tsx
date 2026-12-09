import { DK_LOG_TAIL, type DkContainer } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { useEffect, useRef, useState } from "react";
import { createEngine } from "../../term/engine";
import type { DkApi } from "./source";
import { KitLoading } from "../kit";

const LOG_FONT = 12;
const FOLLOWING = "跟随中";

// 容器日志 (#206): 详情里的一页大视图, 最近 DK_LOG_TAIL 行后一直跟随; 用终端同一个引擎显示, 颜色 (ANSI) 原样, 只读; 离开这一页即停止跟随
// 安卓同名 (ui/docker/DockerLogs.kt)
export function DockerLogs({ dk, c }: { dk: DkApi; c: DkContainer }) {
  const box = useRef<HTMLDivElement>(null);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    let dead = false;
    const cleanup: (() => void)[] = [];
    void (async () => {
      // 等标签页撑开再建, 否则量不到尺寸
      await new Promise((r) => requestAnimationFrame(r));
      if (dead || !box.current) return;
      const e = await createEngine(box.current, { fontSize: LOG_FONT });
      if (dead) return e.dispose();
      cleanup.push(() => e.dispose());
      const ro = new ResizeObserver(() => e.fit());
      ro.observe(box.current);
      cleanup.push(() => ro.disconnect());
      try {
        const f = await dk.logs(
          c.id,
          DK_LOG_TAIL,
          (b) => e.write(fixNewlines(b)),
          (why) => setNote(why),
        );
        if (dead) return f.stop();
        cleanup.push(() => f.stop());
        setNote(FOLLOWING);
      } catch (x) {
        setNote((x as Error).message);
      }
    })();
    return () => {
      dead = true;
      for (const f of cleanup.reverse()) f();
    };
  }, [dk, c.id]);
  return (
    <div className="flex min-h-0 flex-col gap-2">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        {note === null ? (
          <KitLoading inline label="正在读取日志" />
        ) : (
          <Badge variant="outline" dot={note === FOLLOWING ? "success" : "muted"} live={note === FOLLOWING}>
            {note}
          </Badge>
        )}
        最近 {DK_LOG_TAIL} 行
      </div>
      <div ref={box} aria-label={`${c.name} 的日志`} className="h-[62vh] min-h-72 rounded-md border bg-background p-1" />
    </div>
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
