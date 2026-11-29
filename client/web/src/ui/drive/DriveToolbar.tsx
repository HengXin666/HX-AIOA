import type { DriveNode } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@hx/ui/ui/dropdown-menu";
import { Input } from "@hx/ui/ui/input";
import {
  Download,
  Ellipsis,
  Filter,
  FolderInput,
  FolderPlus,
  LayoutGrid,
  Link2,
  List,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useRef } from "react";
import { download, type Dialog } from "./DriveMenu";

export type View = "list" | "grid";
export type Cat = "" | "image" | "video" | "audio" | "doc" | "archive";
export const CATS: { id: Cat; label: string }[] = [
  { id: "", label: "全部类型" },
  { id: "image", label: "图片" },
  { id: "video", label: "视频" },
  { id: "audio", label: "音频" },
  { id: "doc", label: "文档" },
  { id: "archive", label: "压缩包" },
];

// 工具栏 (对照 HX-CF-Drive): 平时是 类型 / 筛选 / 视图 / 新建目录 / 上传 / 更多; 勾选后换成批量操作
export function Toolbar(p: {
  picked: DriveNode[];
  cat: Cat;
  setCat: (c: Cat) => void;
  q: string;
  setQ: (q: string) => void;
  onSearch: () => void;
  view: View;
  pickView: (v: View) => void;
  setDialog: (d: Dialog) => void;
  onUpload: (files: File[]) => void;
  // 只读授权 (#188): 不给新建与上传
  readOnly?: boolean;
  onRefresh: () => void;
  onRemove: () => void;
  onClear: () => void;
}) {
  const { picked, cat, setCat, q, setQ, view, pickView, setDialog } = p;
  const file = useRef<HTMLInputElement>(null);
  const upload = (fs: File[]) => {
    p.onUpload(fs);
    if (file.current) file.current.value = "";
  };
  const doSearch = p.onSearch;
  const removeMany = p.onRemove;
  const clear = p.onClear;
  const load = p.onRefresh;
  return (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {picked.length > 0 ? (
        <>
          <span className="mr-auto text-sm">已选 {picked.length} 项</span>
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              picked.filter((n) => n.kind === "file").forEach(download)
            }
          >
            <Download />
            下载
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              setDialog({ kind: "moveMany", ids: picked.map((n) => n.id) })
            }
          >
            <FolderInput />
            移动到
          </Button>
          <Button size="sm" variant="destructive" onClick={removeMany}>
            <Trash2 />
            删除
          </Button>
          <Button size="sm" variant="ghost" onClick={clear}>
            <X />
            取消
          </Button>
        </>
      ) : (
        <>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline">
                <Filter />
                {cat ? CATS.find((c) => c.id === cat)?.label : "类型"}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-36">
              <DropdownMenuRadioGroup
                value={cat}
                onValueChange={(v) => setCat(v as Cat)}
              >
                {CATS.map((c) => (
                  <DropdownMenuRadioItem key={c.id} value={c.id}>
                    {c.label}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <Input
            size="sm"
            className="w-44 sm:w-60"
            leading={<Search />}
            placeholder="筛选当前目录, 回车搜全部"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && doSearch()}
          />
          <Button
            size="icon-sm"
            variant="outline"
            aria-label={view === "list" ? "网格视图" : "列表视图"}
            onClick={() => pickView(view === "list" ? "grid" : "list")}
          >
            {view === "list" ? <LayoutGrid /> : <List />}
          </Button>
          {!p.readOnly && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setDialog({ kind: "mkdir" })}
            >
              <FolderPlus />
              新建目录
            </Button>
          )}
          {!p.readOnly && (
            <Button size="sm" onClick={() => file.current?.click()}>
              <Upload />
              上传
            </Button>
          )}
          <input
            ref={file}
            type="file"
            multiple
            hidden
            onChange={(e) => upload(Array.from(e.target.files ?? []))}
          />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="ghost" aria-label="更多">
                <Ellipsis />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={load}>
                <RefreshCw />
                刷新
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setDialog({ kind: "shares" })}>
                <Link2 />
                我的分享
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setDialog({ kind: "trash" })}>
                <Trash2 />
                回收站
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
    </div>
  );
}
