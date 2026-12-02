import { Button } from "@hx/ui/ui/button";
import { Input } from "@hx/ui/ui/input";
import { Bookmark, BookmarkPlus, X } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useState } from "react";
import { DEFAULT_QUERY, dropView, sameQuery, savedViews, saveView, type IssueQuery, type SavedView } from "../../../../agentgui/issue";

/** 存的视图 (t3code issueSavedViews): 当前筛选存个名字, 一点就套用; 正在用的那个高亮。按项目分开存在本机 */
export function SavedViews({ cwd, query, onApply }: { cwd: string; query: IssueQuery; onApply: (q: IssueQuery) => void }) {
  const [views, setViews] = useState<SavedView[]>(() => savedViews(cwd));
  const [naming, setNaming] = useState<string | null>(null);
  useEffect(() => setViews(savedViews(cwd)), [cwd]);
  const custom = !sameQuery(query, DEFAULT_QUERY) && !views.some((v) => sameQuery(v.query, query));
  if (!views.length && !custom && naming === null) return null;
  const save = () => {
    if (naming?.trim()) setViews(saveView(cwd, naming, query));
    setNaming(null);
  };
  return (
    <div className="flex flex-wrap items-center gap-1" aria-label="存的视图">
      <AnimatePresence initial={false}>
        {views.map((v) => {
          const on = sameQuery(v.query, query);
          return (
            <m.span key={v.name} layout initial={{ opacity: 0, scale: 0.85 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.85 }} className="group inline-flex items-center">
              <Button size="xs" variant={on ? "secondary" : "ghost"} aria-pressed={on} className="h-6 rounded-full px-2 text-xs" onClick={() => onApply(v.query)}>
                <Bookmark className={on ? "fill-current" : undefined} />
                {v.name}
              </Button>
              <Button size="icon-xs" variant="ghost" className="size-5 opacity-0 group-hover:opacity-100 focus-visible:opacity-100" aria-label={`删除视图 ${v.name}`} onClick={() => setViews(dropView(cwd, v.name))}>
                <X className="size-3" />
              </Button>
            </m.span>
          );
        })}
      </AnimatePresence>
      {naming !== null ? (
        <Input autoFocus aria-label="视图名字" placeholder="视图名字, 回车保存" value={naming} onChange={(e) => setNaming(e.target.value)} onBlur={save} onKeyDown={(e) => (e.key === "Enter" ? save() : e.key === "Escape" && setNaming(null))} className="h-6 w-36 text-xs" />
      ) : (
        custom && (
          <Button size="xs" variant="ghost" className="h-6 rounded-full border border-dashed px-2 text-xs text-muted-foreground" onClick={() => setNaming("")}>
            <BookmarkPlus />
            存为视图
          </Button>
        )
      )}
    </div>
  );
}
