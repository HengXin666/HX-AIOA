import type { AgDirList } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@hx/ui/ui/command";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@hx/ui/ui/dialog";
import { Input } from "@hx/ui/ui/input";
import { CornerLeftUp, Folder, FolderGit2, House } from "lucide-react";
import { useEffect, useState } from "react";
import type { HostConn } from "../../../agentgui/conn";

const HOME = "~";

// 新会话选项目目录: 逐层浏览主机上的目录 (探针 dirs/list), 也可以直接输入路径; 同 t3code 的 "添加项目"
export function DirPicker({ conn, open, onOpenChange, start, onPick }: { conn: HostConn; open: boolean; onOpenChange: (v: boolean) => void; start: string; onPick: (dir: string) => void }) {
  const [list, setList] = useState<AgDirList | null>(null);
  const [path, setPath] = useState(start || HOME);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const go = (p: string) => {
    setBusy(true);
    setErr("");
    conn
      .hx<AgDirList>("dirs/list", { path: p })
      .then((r) => {
        setList(r);
        setPath(r.path);
      })
      .catch((e: Error) => setErr(e.message))
      .finally(() => setBusy(false));
  };
  useEffect(() => {
    if (open) go(start || HOME);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const join = (name: string) => `${(list?.path ?? "").replace(/\/$/, "")}/${name}`;
  const pick = (p: string) => {
    onPick(p);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>选项目目录</DialogTitle>
          <DialogDescription>Agent 在这个目录里工作; 点目录进入, 也可以直接输入路径回车。</DialogDescription>
        </DialogHeader>
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            go(path.trim());
          }}
        >
          <Input size="sm" value={path} onChange={(e) => setPath(e.target.value)} aria-label="目录路径" className="font-mono" leading={<Folder className="size-4" />} />
          <Button size="sm" variant="outline" type="submit" disabled={busy}>
            前往
          </Button>
        </form>
        {err && <p className="text-xs text-destructive">{err}</p>}
        <Command className="rounded-md border" key={list?.path}>
          <CommandInput placeholder="筛选子目录" />
          <CommandList className="max-h-72">
            <CommandEmpty>{busy ? "正在读取" : "没有子目录"}</CommandEmpty>
            <CommandGroup>
              {list?.parent && (
                <CommandItem value=".. 上一级" onSelect={() => go(list.parent as string)}>
                  <CornerLeftUp />
                  上一级
                </CommandItem>
              )}
              {list && list.path !== list.home && (
                <CommandItem value="~ 主目录" onSelect={() => go(HOME)}>
                  <House />
                  主目录
                </CommandItem>
              )}
              {list?.dirs.map((d) => (
                <CommandItem key={d} value={d} onSelect={() => go(join(d))}>
                  <Folder />
                  <span className="truncate">{d}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
        <DialogFooter className="items-center sm:justify-between">
          <span className="flex min-w-0 items-center gap-1 truncate text-xs text-muted-foreground">
            {list?.git && <FolderGit2 className="size-3.5 shrink-0" />}
            {list?.git ? "git 仓库" : ""}
          </span>
          <Button size="sm" disabled={!list || busy} onClick={() => list && pick(list.path)}>
            用这个目录
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
