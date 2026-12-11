import type { DriveNode } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Checkbox } from "@hx/ui/ui/checkbox";
import { ArrowDown, ArrowUpDown, Download, Share2 } from "lucide-react";
import type { ReactNode } from "react";
import { cached } from "../../core/blobcache";
import { LOCALE } from "../../core/constants";
import { sizeText } from "../MessageParts";
import { DriveName } from "./DriveDialogs";
import { TypeIcon } from "./DriveGrid";

export type Sort = "name" | "size" | "time";
type Row = DriveNode & { path?: string };

// 列表 (对照 HX-CF-Drive pages/Files 的表格): 圆角卡片, 勾选列, 可排序表头, 行尾常驻 下载 / 分享 / 更多
export function DriveTable({
  rows,
  sort,
  onSort,
  selected,
  onToggle,
  onToggleAll,
  onOpen,
  onDownload,
  onShare,
  menu,
}: {
  rows: Row[];
  sort: Sort;
  onSort: (s: Sort) => void;
  selected: Set<string>;
  onToggle: (n: DriveNode) => void;
  onToggleAll: () => void;
  onOpen: (n: Row) => void;
  onDownload: (n: DriveNode) => void;
  onShare: (n: DriveNode) => void;
  menu: (n: DriveNode) => ReactNode;
}) {
  const all = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const head = (s: Sort, label: string, cls = "") => (
    <button
      type="button"
      onClick={() => onSort(s)}
      className={`inline-flex items-center gap-1 hover:text-foreground ${cls}`}
    >
      {label}
      {sort === s ? (
        <ArrowDown className="size-3" />
      ) : (
        <ArrowUpDown className="size-3 opacity-50" />
      )}
    </button>
  );
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="grid grid-cols-[2.5rem_1fr_6rem_11rem_6.5rem] items-center border-b border-border px-1 py-2 text-xs text-muted-foreground max-md:grid-cols-[2.5rem_1fr_5rem_6.5rem]">
        <span className="grid place-items-center">
          <Checkbox
            checked={all}
            onCheckedChange={onToggleAll}
            aria-label="全选"
          />
        </span>
        {head("name", "名称")}
        {head("size", "大小", "justify-self-end pr-4")}
        <span className="max-md:hidden">{head("time", "修改时间")}</span>
        <span />
      </div>
      {rows.map((n) => (
        <div
          key={n.id}
          data-node-id={n.id}
          className={`group grid cursor-pointer grid-cols-[2.5rem_1fr_6rem_11rem_6.5rem] items-center border-b border-border px-1 py-2.5 text-sm transition-colors last:border-b-0 hover:bg-muted/40 max-md:grid-cols-[2.5rem_1fr_5rem_6.5rem] ${selected.has(n.id) ? "bg-brand-soft" : ""}`}
          onClick={(e) =>
            e.ctrlKey || e.metaKey || selected.size ? onToggle(n) : onOpen(n)
          }
        >
          <span
            className="grid place-items-center"
            onClick={(e) => e.stopPropagation()}
          >
            <Checkbox
              checked={selected.has(n.id)}
              onCheckedChange={() => onToggle(n)}
              aria-label={`选择 ${n.name}`}
            />
          </span>
          <span className="flex min-w-0 items-center gap-2.5">
            <TypeIcon n={n} className="size-[18px]" />
            <span className="grid min-w-0">
              <DriveName n={n} className="truncate" />
              {n.path && (
                <span className="truncate font-mono text-xs text-muted-foreground">
                  {n.path}
                </span>
              )}
            </span>
            {n.kind === "file" && cached(n) && (
              <span
                className="size-1.5 shrink-0 rounded-full bg-success"
                title="已缓存到本机, 下载不走网络"
              />
            )}
          </span>
          <span className="justify-self-end pr-4 text-muted-foreground tabular-nums">
            {n.kind === "dir" ? "" : sizeText(n.size)}
          </span>
          <span className="whitespace-nowrap text-muted-foreground tabular-nums max-md:hidden">
            {new Date(n.updatedAt).toLocaleString(LOCALE)}
          </span>
          <span
            className="flex justify-end gap-0.5 pr-1"
            onClick={(e) => e.stopPropagation()}
          >
            {n.kind === "file" && (
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="下载"
                className="text-muted-foreground"
                onClick={() => onDownload(n)}
              >
                <Download />
              </Button>
            )}
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="分享"
              className="text-muted-foreground"
              onClick={() => onShare(n)}
            >
              <Share2 />
            </Button>
            {menu(n)}
          </span>
        </div>
      ))}
    </div>
  );
}
