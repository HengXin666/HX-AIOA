import type { FsEntry } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@hx/ui/ui/dialog";
import { Input } from "@hx/ui/ui/input";
import { Copy, Download, FolderInput, FolderOpen, FolderPlus, Package, Pencil, SquareTerminal, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { Tab } from "../../term/tabs";
import { transfers } from "../../term/transfers";
import { TreeMenu, type MenuItem } from "../agent/gui/TreeMenu";

type Node = { path: string; e: FsEntry };
export type FileAction = { kind: "mkdir" | "rename"; name: string } | { kind: "rm" | "cd" | "open" | "copy" };
type Ask = { kind: "mkdir" | "rename" | "rm"; node: Node | null };

// 右键菜单与它弹出的对话框 (新建文件夹 / 改名 / 删除确认); x < 0 表示直接弹 "新建文件夹"
export function FileMenu({ at, tab, onClose, onAct }: { at: { x: number; y: number; node: Node | null } | null; tab: Tab; onClose: () => void; onAct: (a: FileAction, n: Node | null) => void }) {
  const [ask, setAsk] = useState<Ask | null>(null);
  useEffect(() => {
    if (at && at.x < 0) {
      setAsk({ kind: "mkdir", node: null });
      onClose();
    }
  }, [at, onClose]);
  const n = at?.node ?? null;
  const dir = !n || !!n.e.d;
  const items: MenuItem[] = [
    ...(n && !n.e.d ? [{ id: "down", label: "下载", icon: <Download /> }] : []),
    ...(n && n.e.d ? [{ id: "open", label: "设为根目录", icon: <FolderOpen /> }, { id: "tar", label: "打包下载 (tar.gz)", icon: <Package /> }] : []),
    ...(dir ? [{ id: "mkdir", label: "新建文件夹", icon: <FolderPlus />, sep: !!n }, { id: "cd", label: "在终端里 cd 到这里", icon: <SquareTerminal /> }] : []),
    ...(n
      ? [
          { id: "copy", label: "复制路径", icon: <Copy />, sep: true },
          { id: "rename", label: "重命名", icon: <Pencil /> },
          { id: "rm", label: "删除", icon: <Trash2 />, destructive: true },
        ]
      : []),
  ];
  const pick = (id: string) => {
    if (id === "down" && n) transfers.download(tab.fs, n.path, n.e.n);
    else if (id === "tar" && n) transfers.download(tab.fs, n.path, `${n.e.n}.tar.gz`, true);
    else if (id === "mkdir" || id === "rename" || id === "rm") return () => setAsk({ kind: id, node: n });
    else if (id === "cd" || id === "open" || id === "copy") onAct({ kind: id }, n);
  };
  return (
    <>
      <TreeMenu at={at && at.x >= 0 ? { x: at.x, y: at.y, node: n?.path ?? null, back: null } : null} items={items} onPick={pick} onClose={onClose} />
      <NameDialog
        ask={ask?.kind === "mkdir" || ask?.kind === "rename" ? ask : null}
        onClose={() => setAsk(null)}
        onDone={(name) => {
          if (ask?.kind === "mkdir" || ask?.kind === "rename") onAct({ kind: ask.kind, name }, ask.node);
          setAsk(null);
        }}
      />
      <ConfirmDialog
        open={ask?.kind === "rm"}
        onOpenChange={(v) => !v && setAsk(null)}
        title={`删除 ${ask?.node?.e.n ?? ""}?`}
        description={ask?.node?.e.d ? "文件夹和里面的全部内容都会从主机上删除, 不能恢复。" : "文件会从主机上删除, 不能恢复。"}
        confirmLabel="删除"
        tone="destructive"
        onConfirm={() => {
          if (ask?.node) onAct({ kind: "rm" }, ask.node);
          setAsk(null);
        }}
      />
    </>
  );
}

const BAD_NAME = /[/\\]|^\.\.?$/;

function NameDialog({ ask, onClose, onDone }: { ask: Ask | null; onClose: () => void; onDone: (name: string) => void }) {
  const [name, setName] = useState("");
  useEffect(() => setName(ask?.kind === "rename" ? (ask.node?.e.n ?? "") : ""), [ask]);
  const bad = !name.trim() || BAD_NAME.test(name.trim());
  return (
    <Dialog open={!!ask} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {ask?.kind === "rename" ? <Pencil className="size-4" /> : <FolderInput className="size-4" />}
            {ask?.kind === "rename" ? "重命名" : "新建文件夹"}
          </DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!bad) onDone(name.trim());
          }}
          className="flex flex-col gap-4"
        >
          <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} aria-label="名字" placeholder="名字" className="font-mono" />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              取消
            </Button>
            <Button type="submit" disabled={bad}>
              确定
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
