import type { DriveNode } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@hx/ui/ui/dropdown-menu";
import { Download, Ellipsis, Eye, Send, Share2, Trash2 } from "lucide-react";
import { kitToast } from "../kit/feedback";
import { saveAs } from "../../core/blobcache";
import * as drive from "../../core/drive";
import { err } from "./DriveDialogs";

export type Dialog =
  | { kind: "trash" | "shares" | "mkdir" }
  | { kind: "share" | "move" | "send" | "rename"; node: DriveNode }
  | { kind: "moveMany"; ids: string[] }
  | null;
export const download = (n: DriveNode) =>
  void saveAs(n).then(
    (w) => w === "cache" && kitToast.success("已从本机缓存保存, 没走网络"),
    err,
  );

// 一项的操作菜单: 预览, 下载, 发到群, 分享, 改名, 移动, 删除
export function NodeMenu({
  n,
  setDialog,
  onPreview,
}: {
  n: DriveNode;
  setDialog: (d: Dialog) => void;
  onPreview: (n: DriveNode) => void;
}) {
  const isFile = n.kind === "file";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="更多"
          className="text-muted-foreground"
        >
          <Ellipsis />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-40">
        {isFile && (
          <DropdownMenuItem onSelect={() => onPreview(n)}>
            <Eye />
            预览
          </DropdownMenuItem>
        )}
        {isFile && (
          <DropdownMenuItem onSelect={() => download(n)}>
            <Download />
            下载
          </DropdownMenuItem>
        )}
        {isFile && (
          <DropdownMenuItem
            onSelect={() => setDialog({ kind: "send", node: n })}
          >
            <Send />
            发到群
          </DropdownMenuItem>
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
          改名
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setDialog({ kind: "move", node: n })}>
          移动到
        </DropdownMenuItem>
        <DropdownMenuItem
          variant="destructive"
          onSelect={() =>
            void drive
              .remove(n.id)
              .then(() => kitToast.success("已移到回收站"), err)
          }
        >
          <Trash2 />
          删除
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
