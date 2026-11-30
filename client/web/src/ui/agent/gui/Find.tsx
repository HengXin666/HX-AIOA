import { Button } from "@hx/ui/ui/button";
import { Input } from "@hx/ui/ui/input";
import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { countLabel, FIND_MAX, findOccurrences, stepIndex } from "../../../agentgui/find";

// 照 t3code ThreadFindBar + threadFindHighlights: 浮在时间线右上, 用 CSS Custom Highlight 标出命中, 不改消息的 DOM
const HL = "ag-find";
const HL_ACTIVE = "ag-find-active";
const SCOPES = '[data-slot="user-message"], [data-slot="assistant-message"]';
const IGNORE = 'svg, textarea, input, script, style, .sr-only, [aria-hidden="true"], [data-slot="turn-header"], [data-find-ignore]';
const BLOCKS = new Set(["p", "div", "li", "ul", "ol", "pre", "blockquote", "table", "tr", "td", "th", "h1", "h2", "h3", "h4", "h5", "h6", "br", "hr", "button", "summary", "details"]);
const RECOUNT_MS = 150;
const TXT_FIND = "在会话里查找";
const STYLE = `::highlight(${HL}){background-color:color-mix(in oklab,var(--warning) 35%,transparent)}::highlight(${HL_ACTIVE}){background-color:var(--warning);color:#000}`;

type Hl = { set: (k: string, v: unknown) => void; delete: (k: string) => void };
const highlights = (): Hl | null => (globalThis.CSS as unknown as { highlights?: Hl } | undefined)?.highlights ?? null;
const Highlight = (globalThis as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight;

// 每个消息块里按块级元素拼文字再找, 跨粗体 / 链接的命中也能标; 收起看不见的不算
export function collectRanges(root: HTMLElement, query: string): Range[] {
  if (!query) return [];
  const out: Range[] = [];
  for (const scope of root.querySelectorAll(SCOPES)) {
    if (scope.parentElement?.closest(SCOPES)) continue;
    let text = "";
    let nodes: { node: Node; start: number; end: number }[] = [];
    const flush = () => {
      for (const at of findOccurrences(text, query)) {
        const a = nodes.find((x) => x.end > at);
        const b = nodes.find((x) => x.end >= at + query.length);
        if (!a || !b) continue;
        const r = document.createRange();
        r.setStart(a.node, at - a.start);
        r.setEnd(b.node, at + query.length - b.start);
        if (r.getClientRects().length > 0) out.push(r);
      }
      text = "";
      nodes = [];
    };
    const visit = (node: Node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const start = text.length;
        text += (node.nodeValue ?? "").replace(/\r?\n/g, " ");
        nodes.push({ node, start, end: text.length });
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const el = node as Element;
      if (el.matches(IGNORE)) return flush();
      const block = BLOCKS.has(el.tagName.toLowerCase());
      if (block) flush();
      for (const c of el.childNodes) visit(c);
      if (block) flush();
    };
    visit(scope);
    flush();
  }
  return out;
}

const show = (r: Range | undefined) => r?.startContainer.parentElement?.scrollIntoView({ block: "center", behavior: "smooth" });

type Props = { root: RefObject<HTMLElement | null>; open: boolean; focusId: number; partial: boolean; onClose: () => void };

export function FindBar({ root, open, focusId, partial, onClose }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [ranges, setRanges] = useState<Range[]>([]);
  const [active, setActive] = useState(0);
  // 用户换词 / 翻页才滚动; 流式输出触发的重算只更新计数
  const jump = useRef(false);

  useEffect(() => {
    if (!open) return;
    const sel = window.getSelection()?.toString().trim() ?? "";
    if (sel && !sel.includes("\n") && sel.length <= FIND_MAX) setQuery(sel);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.select();
    });
  }, [open, focusId]);

  useEffect(() => {
    const el = root.current;
    if (!open || !el) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const count = () => setRanges(collectRanges(el, query));
    count();
    const mo = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(count, RECOUNT_MS);
    });
    mo.observe(el, { childList: true, subtree: true, characterData: true });
    return () => {
      clearTimeout(timer);
      mo.disconnect();
    };
  }, [open, query, root]);

  const total = ranges.length;
  const cur = total ? Math.min(active, total - 1) : 0;
  useEffect(() => {
    const h = highlights();
    if (!h || !Highlight) return;
    if (!open || !total) {
      h.delete(HL);
      h.delete(HL_ACTIVE);
      return;
    }
    h.set(HL, new Highlight(...ranges.filter((_, i) => i !== cur)));
    h.set(HL_ACTIVE, new Highlight(ranges[cur] as Range));
  }, [open, ranges, cur, total]);
  useEffect(
    () => () => {
      highlights()?.delete(HL);
      highlights()?.delete(HL_ACTIVE);
    },
    [],
  );

  useEffect(() => {
    if (!jump.current) return;
    jump.current = false;
    show(ranges[cur]);
  }, [ranges, cur]);

  if (!open) return null;
  const go = (d: number) => {
    if (!total) return;
    const i = stepIndex(cur, total, d);
    setActive(i);
    show(ranges[i]);
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter") {
      e.preventDefault();
      go(e.shiftKey ? -1 : 1);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  };
  const label = countLabel(cur, total, query);

  return (
    <div role="search" aria-label={TXT_FIND} data-find-ignore className="absolute top-2 right-4 z-30 flex w-[26rem] max-w-[calc(100%-2rem)] items-center gap-0.5 rounded-lg bg-popover p-1 shadow-float ring-1 ring-border">
      <style>{STYLE}</style>
      <Input
        ref={input}
        size="sm"
        value={query}
        maxLength={FIND_MAX}
        spellCheck={false}
        autoComplete="off"
        aria-label={TXT_FIND}
        placeholder={partial ? "在已加载的对话里查找" : TXT_FIND}
        className="min-w-0 flex-1"
        leading={<Search />}
        onChange={(e) => {
          jump.current = true;
          setQuery(e.target.value);
          setActive(0);
        }}
        onKeyDown={onKey}
      />
      <span aria-live="polite" className={`shrink-0 px-1.5 text-xs tabular-nums whitespace-nowrap ${query && !total ? "text-destructive" : "text-muted-foreground"}`}>
        {label}
      </span>
      <Button size="icon-sm" variant="ghost" aria-label="上一处 (Shift+Enter)" title="上一处 (Shift+Enter)" disabled={!total} onClick={() => go(-1)}>
        <ChevronUp />
      </Button>
      <Button size="icon-sm" variant="ghost" aria-label="下一处 (Enter)" title="下一处 (Enter)" disabled={!total} onClick={() => go(1)}>
        <ChevronDown />
      </Button>
      <Button size="icon-sm" variant="ghost" aria-label="关闭查找 (Esc)" title="关闭查找 (Esc)" onClick={onClose}>
        <X />
      </Button>
    </div>
  );
}
