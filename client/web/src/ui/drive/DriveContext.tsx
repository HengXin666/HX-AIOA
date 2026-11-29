import type { DriveNode } from "@hx-aioa/protocol";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@hx/ui/ui/dropdown-menu";
import {
  CheckSquare,
  Copy,
  Download,
  Eye,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Link2,
  PencilLine,
  RefreshCw,
  Send,
  Share2,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useRef, type MouseEvent } from "react";
import { toast } from "sonner";
import * as drive from "../../core/drive";
import { err } from "./DriveDialogs";
import { download, type Dialog } from "./DriveMenu";

// 网盘右键菜单 (#167): 点在一项上给这一项的操作, 点在已勾选的多项上给批量操作, 点空白给目录操作。
// HX-UI 还没有 ContextMenu, 用 DropdownMenu 受控打开, 触发点放在鼠标位置 (HX-UI 补上 ContextMenu 后换掉)
export const NODE_ATTR = "data-node-id";
export type Ctx = { x: number; y: number; node?: DriveNode } | null;

/** 给内容区的 onContextMenu: 找到被点的一项 (行或格子带 data-node-id) */
export function contextOf(e: MouseEvent, rows: DriveNode[]): Ctx {
  const el = (e.target as HTMLElement).closest(`[${NODE_ATTR}]`);
  const id = el?.getAttribute(NODE_ATTR);
  return {
    x: e.clientX,
    y: e.clientY,
    node: id ? rows.find((r) => r.id === id) : undefined,
  };
}

const copy = (text: string, what: string) =>
  void navigator.clipboard
    .writeText(text)
    .then(() => toast.success(`已复制${what}`), err);

export function DriveContext({
  ctx,
  onClose,
  picked,
  path,
  setDialog,
  onOpen,
  onPreview,
  onUpload,
  onRefresh,
  onSelectAll,
  onClear,
  onRemoveMany,
}: {
  ctx: Ctx;
  onClose: () => void;
  picked: DriveNode[];
  path: string;
  setDialog: (d: Dialog) => void;
  onOpen: (n: DriveNode) => void;
  onPreview: (n: DriveNode) => void;
  onUpload: (files: File[]) => void;
  onRefresh: () => void;
  onSelectAll: () => void;
  onClear: () => void;
  onRemoveMany: () => void;
}) {
  const file = useRef<HTMLInputElement>(null);
  const n = ctx?.node;
  const many =
    n !== undefined && picked.length > 1 && picked.some((p) => p.id === n.id);
  return (
    <>
      <input
        ref={file}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          onUpload(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />
      <DropdownMenu
        key={ctx ? `${ctx.x},${ctx.y}` : "closed"}
        open={ctx !== null}
        onOpenChange={(o) => !o && onClose()}
        modal={false}
      >
        <DropdownMenuTrigger asChild>
          <span
            aria-hidden
            className="pointer-events-none fixed size-0"
            style={{ left: ctx?.x ?? 0, top: ctx?.y ?? 0 }}
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          side="bottom"
          sideOffset={2}
          className="min-w-48"
          onCloseAutoFocus={(e) => e.preventDefault()}
        >
          {many ? (
            <>
              <DropdownMenuLabel className="text-xs text-muted-foreground">
                已选 {picked.length} 项
              </DropdownMenuLabel>
              <DropdownMenuItem
                onSelect={() =>
                  picked.filter((p) => p.kind === "file").forEach(download)
                }
              >
                <Download />
                下载其中的文件
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() =>
                  setDialog({ kind: "moveMany", ids: picked.map((p) => p.id) })
                }
              >
                <FolderInput />
                移动到
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onClear}>
                <X />
                取消选择
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onSelect={onRemoveMany}>
                <Trash2 />
                删除 {picked.length} 项
              </DropdownMenuItem>
            </>
          ) : n ? (
            <>
              <DropdownMenuLabel className="max-w-64 truncate text-xs text-muted-foreground">
                {n.name}
              </DropdownMenuLabel>
              {n.kind === "dir" ? (
                <DropdownMenuItem onSelect={() => onOpen(n)}>
                  <FolderOpen />
                  打开
                </DropdownMenuItem>
              ) : (
                <>
                  <DropdownMenuItem onSelect={() => onPreview(n)}>
                    <Eye />
                    预览
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => download(n)}>
                    <Download />
                    下载
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => setDialog({ kind: "send", node: n })}
                  >
                    <Send />
                    发到群
                  </DropdownMenuItem>
                </>
              )}
              <DropdownMenuItem
                onSelect={() => setDialog({ kind: "share", node: n })}
              >
                <Share2 />
                分享
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() => setDialog({ kind: "rename", node: n })}
              >
                <PencilLine />
                改名
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => setDialog({ kind: "move", node: n })}
              >
                <FolderInput />
                移动到
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => copy(n.name, "名字")}>
                <Copy />
                复制名字
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() =>
                  copy(
                    (n as DriveNode & { path?: string }).path ??
                      `${path.replace(/\/$/, "")}/${n.name}`,
                    "路径",
                  )
                }
              >
                <Link2 />
                复制路径
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                onSelect={() =>
                  void drive
                    .remove(n.id)
                    .then(() => toast.success("已移到回收站"), err)
                }
              >
                <Trash2 />
                删除
              </DropdownMenuItem>
            </>
          ) : (
            <>
              <DropdownMenuItem onSelect={() => setDialog({ kind: "mkdir" })}>
                <FolderPlus />
                新建文件夹
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => file.current?.click()}>
                <Upload />
                上传文件
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onRefresh}>
                <RefreshCw />
                刷新
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onSelectAll}>
                <CheckSquare />
                全选
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => setDialog({ kind: "shares" })}>
                <Share2 />
                我的分享
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setDialog({ kind: "trash" })}>
                <Trash2 />
                回收站
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
