import { Input } from "@hx/ui/ui/input";
import { Spin } from "@hx/ui/ui/spin";
import { Toggle } from "@hx/ui/ui/toggle";
import { IconButton } from "@hx/ui/agent";
import { AtSign, CaseSensitive, ChevronRight, Regex, WholeWord } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { groupMatches, type AgSearchMatch, type AgSearchResult } from "../../../agentgui/search";
import { useGui } from "./ctx";
import { basename } from "./parts";

type Opts = { case: boolean; word: boolean; regex: boolean };
type Memo = { q: string; opts: Opts; res?: AgSearchResult; err?: string; shut: string[] };
// 切到文件页看结果再切回来, 查询与结果还在 (按 主机/会话 记在内存)
const memo = new Map<string, Memo>();
const DEBOUNCE_MS = 250;
const NO_OPTS: Opts = { case: false, word: false, regex: false };

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// 预览行里把命中的部分加粗; 正则写错时不高亮
function hitRe(q: string, o: Opts): RegExp | null {
  try {
    const src = o.regex ? q : escapeRe(q);
    return new RegExp(o.word ? `\\b(?:${src})\\b` : src, o.case ? "g" : "gi");
  } catch {
    return null;
  }
}

function Line({ text, re }: { text: string; re: RegExp | null }) {
  const t = text.replace(/^\s+/, "");
  if (!re) return <>{t}</>;
  const out: React.ReactNode[] = [];
  let last = 0;
  for (const m of t.matchAll(re)) {
    if (!m[0]) break;
    out.push(t.slice(last, m.index), <mark key={m.index} className="rounded-sm bg-warning/30 text-foreground">{m[0]}</mark>);
    last = m.index + m[0].length;
  }
  out.push(t.slice(last));
  return <>{out}</>;
}

// 右栏 "搜索": 工作区全文搜索 (对齐 t3code ProjectContentSearchDialog), 结果按文件分组, 点一行在文件页打开并跳到该行
export function SearchPane({ onOpen }: { onOpen: (path: string, line: number) => void }) {
  const { conn, host, sid, insert } = useGui();
  const key = `${host}/${sid}`;
  const [s, setS] = useState<Memo>(() => memo.get(key) ?? { q: "", opts: NO_OPTS, shut: [] });
  const [loading, setLoading] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const first = useRef(Boolean(s.res));
  const save = (next: Memo) => {
    memo.set(key, next);
    setS(next);
  };
  useEffect(() => input.current?.focus(), []);
  useEffect(() => {
    // 从缓存恢复时不重搜
    if (first.current) return void (first.current = false);
    if (!s.q.trim()) return save({ ...s, res: undefined, err: undefined });
    let live = true;
    const t = setTimeout(() => {
      setLoading(true);
      conn
        .hx<AgSearchResult>("fs/search", { sid, q: s.q, ...s.opts })
        .then((res) => live && save({ ...memo.get(key)!, res, err: undefined, shut: [] }))
        .catch((e: Error) => live && save({ ...memo.get(key)!, res: undefined, err: e.message }))
        .finally(() => live && setLoading(false));
    }, DEBOUNCE_MS);
    memo.set(key, s);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.q, s.opts, sid]);

  const groups = s.res ? groupMatches(s.res.matches) : [];
  const re = s.q ? hitRe(s.q, s.opts) : null;
  const flip = (k: keyof Opts) => setS({ ...s, opts: { ...s.opts, [k]: !s.opts[k] } });
  const toggleShut = (p: string) => save({ ...s, shut: s.shut.includes(p) ? s.shut.filter((x) => x !== p) : [...s.shut, p] });
  const opt = (k: keyof Opts, label: string, icon: React.ReactNode) => (
    <Toggle size="sm" aria-label={label} title={label} pressed={s.opts[k]} onPressedChange={() => flip(k)} className="size-7 min-w-7 px-0 [&_svg]:size-4">
      {icon}
    </Toggle>
  );

  return (
    <div className="flex flex-col">
      <div className="sticky top-0 z-10 flex items-center gap-1 border-b bg-background px-2 py-2">
        <Input ref={input} value={s.q} onChange={(e) => setS({ ...s, q: e.target.value })} placeholder="在工作区里搜索" aria-label="搜索内容" className="h-8 flex-1 text-sm" />
        {opt("case", "区分大小写", <CaseSensitive />)}
        {opt("word", "全词匹配", <WholeWord />)}
        {opt("regex", "正则表达式", <Regex />)}
      </div>
      <div className="flex items-center gap-2 px-3 py-1.5 text-xs text-muted-foreground">
        {loading && <Spin className="size-3" />}
        {s.res ? (
          <span>
            {s.res.matches.length} 处结果, 分布在 {groups.length} 个文件
            {s.res.timedOut ? " · 超时, 只列出已找到的" : s.res.truncated ? " · 太多, 只列出前一部分" : ""}
          </span>
        ) : (
          !s.err && <span>输入后自动搜索, 跳过 .gitignore 忽略的文件</span>
        )}
      </div>
      {s.err && <p className="px-3 text-sm text-destructive">{s.err}</p>}
      {s.res && s.res.matches.length === 0 && <p className="px-3 text-sm text-muted-foreground">没有找到</p>}
      <ul>
        {groups.map((g) => {
          const shut = s.shut.includes(g.path);
          const name = basename(g.path);
          return (
            <li key={g.path}>
              <button type="button" onClick={() => toggleShut(g.path)} aria-expanded={!shut} className="flex w-full items-center gap-1.5 px-2 py-1 text-left text-xs hover:bg-muted">
                <ChevronRight className={`size-3.5 shrink-0 text-muted-foreground transition-transform ${shut ? "" : "rotate-90"}`} />
                <span className="shrink-0 font-mono text-foreground">{name}</span>
                <span className="min-w-0 flex-1 truncate font-mono text-muted-foreground" title={g.path}>
                  {g.path.length > name.length ? g.path.slice(0, -name.length - 1) : ""}
                </span>
                <span className="shrink-0 rounded-full bg-muted px-1.5 text-[11px] text-muted-foreground">{g.items.length}</span>
              </button>
              {!shut && (
                <ul>
                  {g.items.map((m: AgSearchMatch) => (
                    <li key={`${m.line}:${m.col}`} className="group flex items-center">
                      <button type="button" onClick={() => onOpen(m.path, m.line)} title={`${m.path}:${m.line}`} className="flex min-w-0 flex-1 items-baseline gap-2 py-0.5 pr-1 pl-7 text-left font-mono text-xs hover:bg-muted">
                        <span className="w-8 shrink-0 text-right text-muted-foreground">{m.line}</span>
                        <span className="min-w-0 flex-1 truncate whitespace-pre text-foreground">
                          <Line text={m.text} re={re} />
                        </span>
                      </button>
                      <IconButton label="插入 @文件:行 到输入框" onClick={() => insert(`@${m.path}:${m.line}`)} className="mr-1 size-6 opacity-0 group-hover:opacity-100 [&_svg]:size-3.5">
                        <AtSign />
                      </IconButton>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
