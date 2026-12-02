import { Badge } from "@hx/ui/ui/badge";
import { Spin } from "@hx/ui/ui/spin";
import { useEffect, useRef, useState, type RefObject } from "react";
import { TXT_RECONNECTING } from "../../term/constants";
import { createEngine, type TermEngine } from "../../term/engine";
import type { TermSession } from "../../term/session";
import { useSession } from "./hooks";

// 终端页与工作台抽屉共用 (#126): 把一个 TermSession 接到渲染引擎上
// 输出先缓着等引擎建好; 输入 / 改尺寸回到会话; 激活时重排并聚焦; 引擎只随会话建一次
export function useTermEngine(session: TermSession, box: RefObject<HTMLDivElement | null>, opt: { fontSize: number; active: boolean; input?: (d: string) => string; onLink?: (uri: string) => boolean }): { eng: RefObject<TermEngine | null>; err: string } {
  const eng = useRef<TermEngine | null>(null);
  const [err, setErr] = useState("");
  const map = useRef(opt.input);
  map.current = opt.input;
  const active = useRef(opt.active);
  active.current = opt.active;

  useEffect(() => {
    let dead = false;
    const pending: Uint8Array[] = [];
    const offOut = session.output.on((b) => (eng.current ? eng.current.write(b) : pending.push(b)));
    const cleanup: (() => void)[] = [offOut];
    void createEngine(box.current!, { fontSize: opt.fontSize, onLink: (u) => opt.onLink?.(u) ?? false })
      .then((e) => {
        if (dead) return e.dispose();
        eng.current = e;
        for (const b of pending.splice(0)) e.write(b);
        cleanup.push(
          e.onData((d) => session.input(map.current ? map.current(d) : d)),
          e.onResize(({ cols, rows }) => session.resize(cols, rows)),
          () => e.dispose(),
        );
        session.resize(e.cols, e.rows);
        const ro = new ResizeObserver(() => e.fit());
        ro.observe(box.current!);
        cleanup.push(() => ro.disconnect());
        if (active.current) e.focus();
      })
      .catch((e: Error) => setErr(e.message));
    return () => {
      dead = true;
      eng.current = null;
      for (const f of cleanup.reverse()) f();
    };
  }, [session]);

  useEffect(() => eng.current?.setFontSize(opt.fontSize), [opt.fontSize]);
  useEffect(() => {
    if (!opt.active) return;
    const r = requestAnimationFrame(() => (eng.current?.fit(), eng.current?.focus()));
    return () => cancelAnimationFrame(r);
  }, [opt.active]);
  return { eng, err };
}

// 右上角的会话状态: 正在打开 / 重连中 (断线不关终端)
export function SessionBadge({ session, low }: { session: TermSession; low?: boolean }) {
  const s = useSession(session);
  if (s.status !== "reconnecting" && s.status !== "opening") return null;
  return (
    <Badge role="status" variant="outline" className={`absolute ${low ? "top-12" : "top-2"} right-3 bg-background/90 text-muted-foreground backdrop-blur`}>
      <Spin size={12} />
      {s.status === "opening" ? "正在打开" : TXT_RECONNECTING}
      {s.status === "reconnecting" && s.reason ? ` · ${s.reason}` : ""}
    </Badge>
  );
}
