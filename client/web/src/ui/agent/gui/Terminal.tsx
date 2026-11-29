import { IconButton } from "@hx/ui/agent";
import { Empty, EmptyDescription, EmptyMedia, EmptyTitle } from "@hx/ui/ui/empty";
import { Plus, SquareTerminal, X } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { STORAGE_AG_TERM_H, TERM_H, TXT_NEED_PTY, TXT_TERM_OFF } from "../../../agentgui/constants";
import { useConn } from "../../../agentgui/hooks";
import nfSymbols from "../../../assets/fonts/nf-symbols.woff2?url";
import type { HostConn } from "../../../agentgui/conn";

// 照 t3code ThreadTerminalDrawer: 会话底部的终端抽屉 (mod+j), 可开多个标签, 拖上沿改高度 (记在本机)
// PTY 在探针上, 开在会话目录 (term/open); 收起抽屉只是藏起来, 离开这个会话才关掉
// HX-UI 还没有终端组件 (HengXin666/HX-UI#73), 先用 xterm.js
type Tab = { n: number; exit?: string };
const enc = new TextEncoder();
const b64 = (s: string) => {
  let bin = "";
  for (const byte of enc.encode(s)) bin += String.fromCharCode(byte);
  return btoa(bin);
};
const unb64 = (s: string) => Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0));
const clampH = (h: number) => Math.min(TERM_H.max, Math.max(TERM_H.min, Math.round(h)));

// zsh 主题 (powerlevel10k 等) 的图标在私用区, 用内置的 Nerd Font 符号子集 (只覆盖这些码位); 正文仍用 Geist Mono
// 不能带 Noto Sans SC 这类比例字体, 否则 xterm 量出的格宽不对, 字母之间被拉开
const NF = "NF Symbols";
const TERM_FONT = `"${NF}", "Geist Mono Variable", ui-monospace, SFMono-Regular, Menlo, monospace`;
const TERM_FONT_SIZE = 13;
let fontsReady: Promise<unknown> | null = null;
// 字体没载完就建终端, 格宽按回退字体量, 之后显示错位 (之前一次能显示一次不能的原因之一)
function loadTermFonts(): Promise<unknown> {
  if (!fontsReady) {
    const face = new FontFace(NF, `url(${nfSymbols}) format("woff2")`, { unicodeRange: "U+2500-259F, U+E000-F8FF" });
    document.fonts.add(face);
    fontsReady = Promise.all([face.load(), document.fonts.load(`${TERM_FONT_SIZE}px "Geist Mono Variable"`)]).catch(() => undefined);
  }
  return fontsReady;
}

export function TerminalDrawer({ host, sid, open, onClose }: { host: string; sid: string; open: boolean; onClose: () => void }) {
  const c = useConn(host);
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [cur, setCur] = useState(0);
  const [h, setH] = useState(() => clampH(Number(localStorage.getItem(STORAGE_AG_TERM_H)) || TERM_H.base));
  const seq = useRef(0);
  const can = c.state === "ready" && Boolean(c.caps?.term);
  const add = () => {
    const n = ++seq.current;
    setTabs((t) => [...t, { n }]);
    setCur(n);
  };
  useEffect(() => {
    if (open && can && tabs.length === 0) add();
  }, [open, can, tabs.length]);
  const closeTab = (n: number) => {
    const rest = tabs.filter((t) => t.n !== n);
    setTabs(rest);
    if (cur === n) setCur(rest[rest.length - 1]?.n ?? 0);
    if (!rest.length) onClose();
  };
  const drag = (e: PointerEvent<HTMLDivElement>) => {
    const y0 = e.clientY;
    const h0 = h;
    const move = (ev: globalThis.PointerEvent) => setH(clampH(h0 + y0 - ev.clientY));
    const up = (ev: globalThis.PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      localStorage.setItem(STORAGE_AG_TERM_H, String(clampH(h0 + y0 - ev.clientY)));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <section aria-label="终端" hidden={!open} className="relative flex shrink-0 flex-col border-t" style={{ height: h }}>
      <div role="separator" aria-orientation="horizontal" aria-label="拖动改终端高度" onPointerDown={drag} className="absolute inset-x-0 -top-1 z-10 h-2 cursor-row-resize touch-none" />
      <header className="flex h-9 shrink-0 items-center gap-1 border-b px-2 text-[13px]">
        <SquareTerminal className="mx-1 size-3.5 text-muted-foreground" />
        <div role="tablist" aria-label="终端标签" className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto">
          {tabs.map((t, i) => (
            <span key={t.n} className={`group flex h-7 shrink-0 items-center rounded-md pl-2.5 pr-1 ${t.n === cur ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/60"}`}>
              <button type="button" role="tab" aria-selected={t.n === cur} onClick={() => setCur(t.n)} className={t.exit ? "line-through opacity-70" : undefined}>
                终端 {i + 1}
              </button>
              <IconButton label={`关闭终端 ${i + 1}`} onClick={() => closeTab(t.n)} className="ml-1 size-5 opacity-60 group-hover:opacity-100 [&_svg]:size-3">
                <X />
              </IconButton>
            </span>
          ))}
          {can && (
            <IconButton label="新终端" onClick={add} className="size-7 text-muted-foreground [&_svg]:size-3.5">
              <Plus />
            </IconButton>
          )}
        </div>
        <IconButton label="收起终端 (Ctrl J)" onClick={onClose} className="size-7 text-muted-foreground [&_svg]:size-3.5">
          <X />
        </IconButton>
      </header>
      {!can ? (
        <Empty className="min-h-0 flex-1 border-0 p-4">
          <EmptyMedia variant="icon">
            <SquareTerminal />
          </EmptyMedia>
          <EmptyTitle>{c.state !== "ready" ? "未连上主机" : "终端用不了"}</EmptyTitle>
          <EmptyDescription>{c.state !== "ready" ? "连上后再开" : c.caps ? TXT_TERM_OFF : TXT_NEED_PTY}</EmptyDescription>
        </Empty>
      ) : (
        <div className="relative min-h-0 flex-1">
          {tabs.map((t) => (
            <XTerm key={t.n} conn={c.c} sid={sid} active={open && t.n === cur} onExit={(why) => setTabs((list) => list.map((x) => (x.n === t.n ? { ...x, exit: why } : x)))} />
          ))}
        </div>
      )}
    </section>
  );
}

// 从主题令牌取终端底色与字色 (令牌可能是 oklch, xterm 只认 rgb / hex: 画到 1 像素上读回来)
function tokenRgb(name: string): string {
  const el = document.createElement("span");
  el.style.color = `var(${name})`;
  document.body.append(el);
  const css = getComputedStyle(el).color;
  el.remove();
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return css;
  ctx.fillStyle = css;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `rgb(${r}, ${g}, ${b})`;
}

// 终端配色跟主题令牌走; 换主题 (html / body 的 class, style, data-theme 变化) 时重新取
const termTheme = () => ({ background: tokenRgb("--background"), foreground: tokenRgb("--foreground"), cursor: tokenRgb("--foreground"), selectionBackground: tokenRgb("--accent") });
const THEME_ATTRS = ["class", "style", "data-theme"];

function XTerm({ conn, sid, active, onExit }: { conn: HostConn; sid: string; active: boolean; onExit: (why: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const api = useRef<{ focus: () => void; fit: () => void } | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let dead = false;
    let tid = "";
    const cleanup: (() => void)[] = [];
    void (async () => {
      const [{ Terminal }, { FitAddon }, { Unicode11Addon }] = await Promise.all([import("@xterm/xterm"), import("@xterm/addon-fit"), import("@xterm/addon-unicode11"), import("@xterm/xterm/css/xterm.css"), loadTermFonts()]);
      if (dead || !box.current) return;
      const term = new Terminal({ fontFamily: TERM_FONT, fontSize: TERM_FONT_SIZE, cursorBlink: true, scrollback: 5000, allowProposedApi: true, theme: termTheme() });
      const fit = new FitAddon();
      term.loadAddon(fit);
      // 宽字符 (中文, emoji, 部分图标) 按 Unicode 11 算两格, 与 zsh 的计算一致, 光标才不会错位
      term.loadAddon(new Unicode11Addon());
      term.unicode.activeVersion = "11";
      term.open(box.current);
      fit.fit();
      cleanup.push(() => term.dispose());
      let raf = 0;
      const mo = new MutationObserver(() => {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => (term.options.theme = termTheme()));
      });
      for (const el of [document.documentElement, document.body]) mo.observe(el, { attributes: true, attributeFilter: THEME_ATTRS });
      cleanup.push(() => (mo.disconnect(), cancelAnimationFrame(raf)));
      api.current = { focus: () => term.focus(), fit: () => fit.fit() };
      const off = conn.term.on((e) => {
        if (e.tid !== tid) return;
        if (e.d) term.write(unb64(e.d));
        if (e.exit !== undefined) {
          term.write(`\r\n\x1b[2m[${e.exit}]\x1b[0m\r\n`);
          onExit(e.exit);
          tid = "";
        }
      });
      cleanup.push(off);
      try {
        tid = (await conn.hx<{ tid: string }>("term/open", { sid, cols: term.cols, rows: term.rows })).tid;
      } catch (e) {
        setErr((e as Error).message);
        return;
      }
      if (dead) return void conn.hx("term/close", { tid }).catch(() => undefined);
      cleanup.push(() => tid && void conn.hx("term/close", { tid }).catch(() => undefined));
      const data = term.onData((d) => tid && void conn.hx("term/write", { tid, d: b64(d) }).catch(() => undefined));
      const size = term.onResize(({ cols, rows }) => tid && void conn.hx("term/resize", { tid, cols, rows }).catch(() => undefined));
      cleanup.push(() => (data.dispose(), size.dispose()));
      const ro = new ResizeObserver(() => box.current?.offsetParent && fit.fit());
      ro.observe(box.current);
      cleanup.push(() => ro.disconnect());
      term.focus();
    })();
    return () => {
      dead = true;
      for (const f of cleanup.reverse()) f();
    };
  }, [conn, sid]);
  useEffect(() => {
    if (!active) return;
    const t = requestAnimationFrame(() => (api.current?.fit(), api.current?.focus()));
    return () => cancelAnimationFrame(t);
  }, [active]);
  return (
    <div hidden={!active} className="absolute inset-0 px-2 py-1">
      {err ? <p className="p-2 text-sm text-destructive">{err}</p> : <div ref={box} className="size-full" />}
    </div>
  );
}
