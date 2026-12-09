import { CLOUD_AGENT_MAIN_KIND, type CloudAgentProject } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@hx/ui/ui/popover";
import { ChevronDown, FolderKanban, Loader2, MessageCircle, Plus, Search, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { TXT_CA_MAIN } from "./constants";
import { StatusPill } from "./Status";
import { when } from "./util";
import { KitLoading, KitQuiet } from "../kit";

// 会话切换 (#187): 下拉里的内联列表, 框内滚动, 一次只渲染一页, 滚到底再接着加;
// 聊天对话固定在最上, 其余按最近更新排序; 可筛 "工作中", 每行可删
const PAGE = 30;
const NEAR_BOTTOM_PX = 120;
type Filter = "all" | "working";

export const isWorking = (p: CloudAgentProject) => p.status === "working";
export const titleOf = (p: CloudAgentProject) => p.title || (p.kind === CLOUD_AGENT_MAIN_KIND ? TXT_CA_MAIN : "未命名项目");

/** 主对话在前, 其余按最近更新 */
export function sortProjects(list: CloudAgentProject[]): CloudAgentProject[] {
  return [...list].sort((a, b) => Number(b.kind === CLOUD_AGENT_MAIN_KIND) - Number(a.kind === CLOUD_AGENT_MAIN_KIND) || (b.activityAt ?? 0) - (a.activityAt ?? 0));
}

/** 打开账号时默认进哪个会话: 正在工作且最新的, 其次上次看的, 再次最近更新的 */
export function pickDefault(list: CloudAgentProject[], last?: string): string | undefined {
  const recent = [...list].sort((a, b) => (b.activityAt ?? 0) - (a.activityAt ?? 0));
  return recent.find(isWorking)?.id ?? (last && list.some((p) => p.id === last) ? last : undefined) ?? recent[0]?.id;
}

function Row({ p, active, liveText, onPick, onDelete }: { p: CloudAgentProject; active: boolean; liveText?: string; onPick: () => void; onDelete?: () => Promise<void> }) {
  const main = p.kind === CLOUD_AGENT_MAIN_KIND;
  const Icon = main ? MessageCircle : FolderKanban;
  return (
    <div className={`group/row flex items-center gap-1 rounded-lg pr-1 transition-colors ${active ? "bg-accent" : "hover:bg-muted/70"}`}>
      <button type="button" onClick={onPick} className="flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-lg">
        <Icon className={`size-4 shrink-0 ${isWorking(p) ? "text-sky-500" : "text-muted-foreground"}`} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm text-foreground">{titleOf(p)}</span>
          <span className="truncate text-[11px] text-muted-foreground">{isWorking(p) && liveText ? liveText : main ? "聊天对话" : p.activityAt ? `${when(p.activityAt)} 更新` : "项目对话"}</span>
        </span>
        {isWorking(p) ? (
          <StatusPill tone="info" icon={Loader2} spin>
            工作中
          </StatusPill>
        ) : p.status === "unread" ? (
          <span aria-label="有未读" className="size-2 shrink-0 rounded-full bg-sky-500" />
        ) : null}
      </button>
      {onDelete && (
        <ConfirmDialog
          trigger={
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label="删除"
              className="opacity-0 transition-opacity group-hover/row:opacity-100 focus-visible:opacity-100 text-muted-foreground hover:text-destructive"
            >
              <Trash2 />
            </Button>
          }
          tone="destructive"
          title={`删除 "${titleOf(p)}"?`}
          description="会从云端删除这个对话, 不能恢复。"
          confirmLabel="删除"
          onConfirm={onDelete}
        />
      )}
    </div>
  );
}

export function SessionPicker({
  projects,
  session,
  liveText,
  onSession,
  onDelete,
  onNew,
}: {
  projects: CloudAgentProject[] | null;
  session: string;
  liveText?: string;
  onSession: (id: string) => void;
  onDelete: (p: CloudAgentProject) => Promise<void>;
  onNew: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [count, setCount] = useState(PAGE);
  const box = useRef<HTMLDivElement>(null);
  const all = useMemo(() => sortProjects(projects ?? []), [projects]);
  const working = all.filter(isWorking).length;
  const list = useMemo(() => {
    const k = q.trim().toLowerCase();
    return all.filter((p) => (filter === "all" || isWorking(p)) && (!k || titleOf(p).toLowerCase().includes(k)));
  }, [all, q, filter]);
  useEffect(() => {
    setCount(PAGE);
    box.current?.scrollTo({ top: 0 });
  }, [q, filter, open]);
  const cur = all.find((p) => p.id === session);
  const onScroll = () => {
    const el = box.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX && count < list.length) setCount((n) => n + PAGE);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" className="max-w-64 gap-2">
          {cur && isWorking(cur) ? <Loader2 className="animate-spin text-sky-500" /> : <FolderKanban />}
          <span className="truncate">{projects === null ? "加载会话中" : cur ? titleOf(cur) : "选择会话"}</span>
          {working > 0 && <span className="rounded bg-sky-500/15 px-1 text-[10px] font-semibold text-sky-600 dark:text-sky-400">{working}</span>}
          <ChevronDown className="opacity-60" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex w-80 flex-col gap-2 p-2">
        <div className="flex items-center gap-2 rounded-lg bg-muted/60 px-2.5">
          <Search className="size-3.5 text-muted-foreground" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={`搜索 ${all.length} 个会话`}
            className="h-8 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </div>
        <div className="flex items-center gap-1">
          {(
            [
              ["all", `全部 ${all.length}`],
              ["working", `工作中 ${working}`],
            ] as const
          ).map(([v, label]) => (
            <button
              key={v}
              type="button"
              onClick={() => setFilter(v)}
              className={`rounded-md px-2 py-1 text-xs transition-colors ${filter === v ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:bg-muted/70"}`}
            >
              {label}
            </button>
          ))}
          <Button size="xs" variant="ghost" className="ml-auto" onClick={() => (setOpen(false), onNew())}>
            <Plus />
            新建项目
          </Button>
        </div>
        <div ref={box} onScroll={onScroll} className="-mx-1 flex max-h-[min(60vh,28rem)] flex-col gap-0.5 overflow-y-auto px-1">
          {list.slice(0, count).map((p) => (
            <Row
              key={p.id}
              p={p}
              active={p.id === session}
              liveText={liveText}
              onPick={() => (onSession(p.id), setOpen(false))}
              onDelete={p.kind === CLOUD_AGENT_MAIN_KIND ? undefined : () => onDelete(p)}
            />
          ))}
          {!list.length && (projects === null ? <KitLoading rows={2} /> : <KitQuiet>{filter === "working" ? "没有正在工作的会话" : "没有匹配的会话"}</KitQuiet>)}
          {count < list.length && <p className="py-2 text-center text-[11px] text-muted-foreground">继续下滑加载更多 ({list.length - count})</p>}
        </div>
      </PopoverContent>
    </Popover>
  );
}
