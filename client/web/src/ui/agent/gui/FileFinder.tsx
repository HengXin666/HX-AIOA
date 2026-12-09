import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@hx/ui/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@hx/ui/ui/dialog";
import { Kbd } from "@hx/ui/ui/kbd";
import { Spin } from "@hx/ui/ui/spin";
import { IconButton } from "@hx/ui/agent";
import { AtSign, File } from "lucide-react";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { formatKey } from "../../../agentgui/keybindings";
import { matchIndices, rankFiles, type AgFsFiles } from "../../../agentgui/search";
import { useGui } from "./ctx";
import { basename } from "./parts";
import { KitLoading } from "../../kit";

// 一次最多列这么多条, 与 t3code 的 PROJECT_FILE_PICKER_RESULT_LIMIT 同量级
const LIMIT = 80;
const INSERT_KEY = "mod+↵";

function Marked({ text, hit }: { text: string; hit: number[] }) {
  if (hit.length === 0) return <>{text}</>;
  const set = new Set(hit);
  return (
    <>
      {[...text].map((ch, i) =>
        set.has(i) ? (
          <span key={i} className="font-semibold text-primary">
            {ch}
          </span>
        ) : (
          ch
        ),
      )}
    </>
  );
}

// 文件模糊搜索 (mod+p, 对齐 t3code ProjectFilePicker): 列会话 cwd 下的文件, 回车在右栏打开, mod+回车插入 @引用
export function FileFinder({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const { conn, sid, openRight, insert } = useGui();
  const [list, setList] = useState<{ data?: AgFsFiles; err?: string }>({});
  const [q, setQ] = useState("");
  const [sel, setSel] = useState("");
  const dq = useDeferredValue(q);
  useEffect(() => {
    if (!open) return;
    let live = true;
    setList({});
    conn
      .hx<AgFsFiles>("fs/files", { sid })
      .then((data) => live && setList({ data }))
      .catch((e: Error) => live && setList({ err: e.message }));
    return () => {
      live = false;
    };
  }, [open, conn, sid]);
  const shown = useMemo(() => rankFiles(list.data?.files ?? [], dq, LIMIT), [list.data, dq]);
  // 选中项受控 (mod+回车要知道选了谁): 列表变了就回到第一条
  useEffect(() => setSel(shown[0] ?? ""), [shown]);
  const done = (fn: () => void) => {
    onOpenChange(false);
    setQ("");
    fn();
  };
  // 先清空再给路径: 同一个文件再选一次也会重新打开
  const openFile = (p: string) =>
    done(() => {
      openRight("files");
      requestAnimationFrame(() => openRight("files", p));
    });
  const cite = (p: string) => done(() => insert(`@${p}`));
  const total = list.data?.files.length ?? 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* 贴在上方, 结果变少时框不跳 (同 t3code) */}
      <DialogContent className="top-[15vh] translate-y-0 overflow-hidden p-0 sm:max-w-2xl" showCloseButton={false}>
        <DialogHeader className="sr-only">
          <DialogTitle>搜索文件</DialogTitle>
          <DialogDescription>按文件名模糊搜索会话目录里的文件</DialogDescription>
        </DialogHeader>
        <Command
          shouldFilter={false}
          value={sel}
          onValueChange={setSel}
          className="[&_[cmdk-input]]:h-12 **:data-[slot=command-input-wrapper]:h-12"
          onKeyDown={(e) => {
            // mod+回车: 插入引用而不是打开
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && sel) {
              e.preventDefault();
              e.stopPropagation();
              cite(sel);
            }
          }}
        >
          <CommandInput placeholder="搜索文件, 支持模糊匹配 (如 rp 找到 RightPane)" value={q} onValueChange={setQ} aria-label="搜索文件" />
          <CommandList className="max-h-[60vh] p-1">
            {!list.data && !list.err && <Spin className="m-4" />}
            {list.err && <p className="p-3 text-sm text-destructive">{list.err}</p>}
            {list.data && <CommandEmpty>{total === 0 ? "这个目录里没有文件" : "没有匹配的文件"}</CommandEmpty>}
            {shown.map((p) => {
              const name = basename(p);
              const dir = p.length > name.length ? p.slice(0, p.length - name.length - 1) : "";
              const hitName = dq.includes("/") ? [] : matchIndices(name, dq);
              return (
                <CommandItem key={p} value={p} onSelect={() => openFile(p)} className="group gap-2 py-1.5">
                  <File className="text-muted-foreground" />
                  <span className="shrink-0 font-mono text-xs text-foreground">
                    <Marked text={name} hit={hitName} />
                  </span>
                  <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground" title={p}>
                    {hitName.length === 0 && dq ? <Marked text={dir} hit={matchIndices(dir, dq.replace(/\/[^/]*$/, ""))} /> : dir}
                  </span>
                  <IconButton
                    label="插入引用"
                    className="size-6 opacity-0 group-data-[selected=true]:opacity-100 [&_svg]:size-3.5"
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={(e) => {
                      e.stopPropagation();
                      cite(p);
                    }}
                  >
                    <AtSign />
                  </IconButton>
                </CommandItem>
              );
            })}
          </CommandList>
          <div className="flex items-center gap-3 border-t px-3 py-2 text-xs text-muted-foreground">
            <span className="flex items-center gap-1">
              <Kbd>↵</Kbd> 在右栏打开
            </span>
            <span className="flex items-center gap-1">
              <Kbd>{formatKey(INSERT_KEY).join(" ")}</Kbd> 插入引用
            </span>
            <span className="ml-auto">
              {list.data ? `${total} 个文件${list.data.truncated ? " (太多, 只列了一部分)" : ""}${list.data.source === "git" ? " · 已跳过 .gitignore 忽略的" : ""}` : <KitLoading inline label="正在读取文件" />}
            </span>
          </div>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
