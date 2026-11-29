import type { DriveNode } from "@hx-aioa/protocol";
import {
  Check,
  FileArchive,
  FileAudio,
  FileCode,
  FileImage,
  FileText,
  FileVideo,
  File as FileIcon,
  Folder,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cached, isImage, load, peek, THUMB_MAX } from "../../core/blobcache";
import { sizeText } from "../MessageParts";
import { TONE } from "../overview/parts";

// 文件类型 -> 图标与颜色 (对照 HX-CF-Drive icons.fileIcon): 文件夹琥珀, 图片青, 视频品红, 音频蓝, 文档绿, 代码绿, 压缩包灰
export function typeOf(n: DriveNode): { icon: LucideIcon; color: string } {
  if (n.kind === "dir") return { icon: Folder, color: TONE.amber };
  const m = n.mime ?? "";
  if (m.startsWith("image/")) return { icon: FileImage, color: TONE.teal };
  if (m.startsWith("video/")) return { icon: FileVideo, color: TONE.accent };
  if (m.startsWith("audio/")) return { icon: FileAudio, color: TONE.primary };
  if (m === "application/pdf" || m.startsWith("text/"))
    return { icon: FileText, color: TONE.green };
  if (/json|xml|javascript|typescript|yaml/.test(m))
    return { icon: FileCode, color: TONE.green };
  if (/zip|tar|gzip|7z|rar|compressed/.test(m))
    return { icon: FileArchive, color: TONE.muted };
  return { icon: FileIcon, color: TONE.muted };
}

export function TypeIcon({
  n,
  className = "size-4",
}: {
  n: DriveNode;
  className?: string;
}) {
  const t = typeOf(n);
  return (
    <t.icon className={`shrink-0 ${className}`} style={{ color: t.color }} />
  );
}

// 缩略图: 小图片进入视口才取 (走本机缓存, 取过的预览与下载都不再请求)
function Thumb({ n }: { n: DriveNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const want = isImage(n) && n.size <= THUMB_MAX;
  const [src, setSrc] = useState<string | null>(() => (want ? peek(n) : null));
  useEffect(() => {
    if (!want || src || !ref.current) return;
    let live = true;
    const io = new IntersectionObserver((es) => {
      if (!es.some((e) => e.isIntersecting)) return;
      io.disconnect();
      load(n).then(
        (u) => live && setSrc(u),
        () => undefined,
      );
    });
    io.observe(ref.current);
    return () => {
      live = false;
      io.disconnect();
    };
  }, [n.id, want]);
  return (
    <div
      ref={ref}
      className="grid aspect-square place-items-center overflow-hidden bg-muted/30"
    >
      {src ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          className="size-full object-cover"
        />
      ) : (
        <TypeIcon n={n} className="size-10 stroke-[1.5]" />
      )}
    </div>
  );
}

// 网格 / 画廊 (对照 HX-CF-Drive components/Grid.tsx): 方形缩略区 + 名字与大小; 悬停出勾选框, 已选描边
export function DriveGrid({
  rows,
  selected,
  onToggle,
  onOpen,
  menu,
}: {
  rows: DriveNode[];
  selected: Set<string>;
  onToggle: (n: DriveNode) => void;
  onOpen: (n: DriveNode) => void;
  menu: (n: DriveNode) => ReactNode;
}) {
  return (
    <ul
      className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(10rem,1fr))]"
      aria-label="文件网格"
    >
      {rows.map((n) => {
        const on = selected.has(n.id);
        return (
          <li
            key={n.id}
            data-node-id={n.id}
            className={`group relative flex cursor-pointer flex-col overflow-hidden rounded-xl border bg-card transition-colors hover:border-ring/60 hover:bg-accent/40 ${on ? "border-brand ring-1 ring-brand" : "border-border"}`}
            onClick={(e) =>
              e.ctrlKey || e.metaKey || selected.size ? onToggle(n) : onOpen(n)
            }
          >
            <Thumb n={n} />
            <div className="flex items-center gap-1 px-2.5 py-2">
              <span className="grid min-w-0 flex-1 gap-0.5">
                <span className="truncate text-sm" title={n.name}>
                  {n.name}
                </span>
                <span className="flex items-center gap-1.5 truncate text-xs text-muted-foreground tabular-nums">
                  {n.kind === "dir" ? "目录" : sizeText(n.size)}
                  {n.kind === "file" && cached(n) && (
                    <span
                      className="size-1.5 rounded-full bg-success"
                      title="已缓存到本机"
                    />
                  )}
                </span>
              </span>
              <span onClick={(e) => e.stopPropagation()}>{menu(n)}</span>
            </div>
            <button
              type="button"
              aria-label={on ? `取消选择 ${n.name}` : `选择 ${n.name}`}
              aria-pressed={on}
              className={`absolute top-2 left-2 grid size-6 place-items-center rounded-md border backdrop-blur transition-opacity ${on ? "border-brand bg-brand text-brand-foreground opacity-100" : "bg-background/80 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"}`}
              onClick={(e) => {
                e.stopPropagation();
                onToggle(n);
              }}
            >
              {on && <Check className="size-4" />}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
