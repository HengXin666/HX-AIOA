import type { FsEntry } from "@hx-aioa/protocol";
import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";
import { Copy, Download, FolderOpen, FolderPlus, Package, Pencil, SquareTerminal, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { Tab } from "../../term/tabs";
import { transfers } from "../../term/transfers";
import { TreeMenu, type MenuItem } from "../agent/gui/TreeMenu";
import { KitNameDialog } from "../kit";

type Node = { path: string; e: FsEntry };
export type FileAction = { kind: "mkdir"; name: string } | { kind: "rm" | "cd" | "open" | "copy" };
type Ask = { kind: "mkdir" | "rm"; node: Node | null };

// 右键菜单与它弹出的对话框 (新建文件夹 / 删除确认; 改名在行上就地改); x < 0 表示直接弹 "新建文件夹"
export function FileMenu({ at, tab, onClose, onAct, onRename }: { at: { x: number; y: number; node: Node | null } | null; tab: Tab; onClose: () => void; onAct: (a: FileAction, n: Node | null) => void; onRename: (n: Node) => void }) {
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
    else if (id === "rename" && n) return () => onRename(n);
    else if (id === "mkdir" || id === "rm") return () => setAsk({ kind: id, node: n });
    else if (id === "cd" || id === "open" || id === "copy") onAct({ kind: id }, n);
  };
  return (
    <>
      <TreeMenu at={at && at.x >= 0 ? { x: at.x, y: at.y, node: n?.path ?? null, back: null } : null} items={items} onPick={pick} onClose={onClose} />
      <KitNameDialog open={ask?.kind === "mkdir"} title="新建文件夹" placeholder="名字" validate={fileNameError} onClose={() => setAsk(null)} onSubmit={(name) => onAct({ kind: "mkdir", name }, ask?.node ?? null)} />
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
/** 文件名校验: 不能含斜杠, 不能是 . 或 .. */
export const fileNameError = (v: string) => (BAD_NAME.test(v) ? "不能含 / 或 \\, 也不能是 . 或 .." : null);
