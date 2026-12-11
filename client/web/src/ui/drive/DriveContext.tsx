import type { DriveNode } from "@hx-aioa/protocol";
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
import { kitToast } from "../kit/feedback";
import * as drive from "../../core/drive";
import { copyText, KitMenu, KitMenuItems, type KitMenuItem } from "../kit/KitMenu";
import { err } from "./DriveDialogs";
import { download, type Dialog } from "./DriveMenu";

// 网盘右键菜单 (#167): 点在一项上给这一项的操作, 点在已勾选的多项上给批量操作, 点空白给目录操作。
// 菜单项是数据, 经 KitMenu 在指针处打开 (#535)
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
  const manyItems = (): KitMenuItem[] => [
    { title: `已选 ${picked.length} 项` },
    { label: "下载其中的文件", icon: Download, onSelect: () => picked.filter((p) => p.kind === "file").forEach(download) },
    { label: "移动到", icon: FolderInput, onSelect: () => setDialog({ kind: "moveMany", ids: picked.map((p) => p.id) }) },
    { label: "取消选择", icon: X, onSelect: onClear },
    "sep",
    { label: `删除 ${picked.length} 项`, icon: Trash2, danger: true, onSelect: onRemoveMany },
  ];
  const nodeItems = (n: DriveNode): KitMenuItem[] => {
    const isFile = n.kind !== "dir";
    const full = (n as DriveNode & { path?: string }).path ?? `${path.replace(/\/$/, "")}/${n.name}`;
    return [
      { title: n.name },
      { label: "打开", icon: FolderOpen, hidden: isFile, onSelect: () => onOpen(n) },
      { label: "预览", icon: Eye, hidden: !isFile, onSelect: () => onPreview(n) },
      { label: "下载", icon: Download, hidden: !isFile, onSelect: () => download(n) },
      { label: "发到群", icon: Send, hidden: !isFile, onSelect: () => setDialog({ kind: "send", node: n }) },
      { label: "分享", icon: Share2, onSelect: () => setDialog({ kind: "share", node: n }) },
      "sep",
      { label: "改名", icon: PencilLine, onSelect: () => setDialog({ kind: "rename", node: n }) },
      { label: "移动到", icon: FolderInput, onSelect: () => setDialog({ kind: "move", node: n }) },
      { label: "复制名字", icon: Copy, onSelect: () => copyText(n.name, "名字") },
      { label: "复制路径", icon: Link2, onSelect: () => copyText(full, "路径") },
      "sep",
      { label: "删除", icon: Trash2, danger: true, onSelect: () => void drive.remove(n.id).then(() => kitToast.success("已移到回收站"), err) },
    ];
  };
  const dirItems = (): KitMenuItem[] => [
    { label: "新建文件夹", icon: FolderPlus, onSelect: () => setDialog({ kind: "mkdir" }) },
    { label: "上传文件", icon: Upload, onSelect: () => file.current?.click() },
    { label: "刷新", icon: RefreshCw, onSelect: onRefresh },
    { label: "全选", icon: CheckSquare, onSelect: onSelectAll },
    "sep",
    { label: "我的分享", icon: Share2, onSelect: () => setDialog({ kind: "shares" }) },
    { label: "回收站", icon: Trash2, onSelect: () => setDialog({ kind: "trash" }) },
  ];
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
      <KitMenu at={ctx} onClose={onClose} className="min-w-48">
        <KitMenuItems items={many ? manyItems() : n ? nodeItems(n) : dirItems()} />
      </KitMenu>
    </>
  );
}
