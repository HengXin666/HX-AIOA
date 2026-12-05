import { BUNDLE_VIA_DEPTH, isCloudMediaHubUrl, type BundleInfo, type FileRef } from "@hx-aioa/protocol";
import { File as FileIcon, Layers } from "lucide-react";
import { lazy, Suspense, useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { fileUrl, openFile } from "../core/files";
import { MEDIA_GONE, openHubMedia, useMediaSrc } from "../core/hubmedia";
import { EXTERNAL } from "../core/constants";

const BundleView = lazy(() => import("./chat/BundleView"));
const ImageViewer = lazy(() => import("./cloudagent/ImageViewer").then((m) => ({ default: m.ImageViewer })));

const URL_RE = /(https?:\/\/[^\s<>"']+)/g;
export const MENTION_RE = /(@[^\s@,.!?，。!?]+)/g;

// 站内一律新标签页打开, 不内嵌浏览器 (见 docs/design/web-arch.md 第 5 节); @ 提及加粗着色
export function richText(text: string): ReactNode[] {
  return text.split(URL_RE).flatMap((part, i) =>
    i % 2 === 1
      ? [
          <a key={i} href={part} {...EXTERNAL} className="break-all text-brand underline-offset-2 hover:underline">
            {part}
          </a>,
        ]
      : part.split(MENTION_RE).map((s, j) =>
          j % 2 === 1 ? (
            <span key={`${i}-${j}`} className="font-medium text-brand [.bg-primary_&]:text-current [.bg-primary_&]:underline">
              {s}
            </span>
          ) : (
            s
          ),
        ),
  );
}

// HTML 卡片: 沙箱 iframe, 不给脚本; 链接从新标签页打开
export function HtmlCard({ html }: { html: string }) {
  const doc = `<!doctype html><meta charset="utf-8"><base target="_blank"><style>body{margin:0;font:14px system-ui;color-scheme:light dark}img{max-width:100%}</style>${html}`;
  return <iframe title="卡片" sandbox="allow-popups allow-popups-to-escape-sandbox" srcDoc={doc} className="h-64 w-full max-w-xl rounded-lg border border-border bg-background" loading="lazy" />;
}

export function sizeText(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

const open = (f: FileRef) => void openFile(f.id, f.name).catch((e: Error) => toast.error(e.message));

// 附件: 图片显示缩略图 (下载地址带票据, img 直接用), 点开在页内看大图; 其他文件一张卡片, 点开在新标签页
export function FileView({ file }: { file: FileRef }) {
  const image = file.mime.startsWith("image/");
  const [src, setSrc] = useState<string | null>(null);
  const [big, setBig] = useState(false);
  useEffect(() => {
    if (!image) return;
    let live = true;
    void fileUrl(file.id).then((u) => live && setSrc(u));
    return () => {
      live = false;
    };
  }, [file.id, image]);
  if (image && src) {
    return (
      <>
        <button type="button" onClick={() => setBig(true)} className={THUMB_BOX} aria-label={`查看 ${file.name}`}>
          <img src={src} alt={file.name} loading="lazy" className={THUMB_IMG} />
        </button>
        {big && (
          <Suspense fallback={null}>
            <ImageViewer url={src} name={file.name} onClose={() => setBig(false)} />
          </Suspense>
        )}
      </>
    );
  }
  return (
    <button type="button" onClick={() => open(file)} className={FILE_CARD}>
      <FileFace name={file.name} sub={sizeText(file.size)} />
    </button>
  );
}

// 附件的外观 (群聊 FileView 与按地址的 MediaLink 共用)
export const THUMB_BOX = "block overflow-hidden rounded-lg border border-border";
export const THUMB_IMG = "max-h-64 max-w-[16rem] object-cover";
export const FILE_CARD = "flex w-64 max-w-full items-center gap-3 rounded-lg border border-border bg-card p-2 text-left hover:bg-muted";

export function FileFace({ name, sub }: { name: string; sub: string }) {
  return (
    <>
      <FileIcon className="size-8 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm text-foreground">{name}</span>
        <span className="text-xs text-muted-foreground">{sub}</span>
      </span>
    </>
  );
}

/**
 * 按地址的附件 (云 Agent 对话的 media): 与群聊附件同样的缩略图 / 文件卡, 点开新标签页;
 * Hub 代理地址带凭证取成 blob 再显示 / 打开; 没有地址 (云端内部引用) 时只画卡片, 次行说明 "云端暂未提供下载"。
 */
export function MediaLink({ image, name, url, sub }: { image: boolean; name: string; url?: string; sub: string }) {
  const src = useMediaSrc(image ? url : undefined);
  const hub = url && isCloudMediaHubUrl(url) ? url : null;
  const onClick = hub ? (e: MouseEvent) => (e.preventDefault(), void openHubMedia(hub).catch((err: Error) => toast.error(err.message))) : undefined;
  if (image && url && src) {
    return (
      <a href={url} {...EXTERNAL} onClick={onClick} className={THUMB_BOX}>
        <img src={src} alt={name} loading="lazy" className={THUMB_IMG} />
      </a>
    );
  }
  if (!url || src === false) {
    return (
      <span className={FILE_CARD}>
        <FileFace name={name} sub={url ? [sub, MEDIA_GONE].filter(Boolean).join(" · ") : sub} />
      </span>
    );
  }
  return (
    <a href={url} {...EXTERNAL} onClick={onClick} className={FILE_CARD}>
      <FileFace name={name} sub={sub} />
    </a>
  );
}

// 合并转发卡片: 点开看详情 (懒加载); 嵌套超过服务端允许的层数时只显示摘要
export function BundleCard({ b, via }: { b: BundleInfo; via: number[] }) {
  const [open, setOpen] = useState(false);
  const can = via.length <= BUNDLE_VIA_DEPTH;
  return (
    <>
      <button type="button" disabled={!can} onClick={() => setOpen(true)} className="w-64 max-w-full rounded-lg border border-border bg-card p-2 text-left text-sm hover:bg-muted disabled:hover:bg-card">
        <div className="mb-1 flex items-center gap-1 font-medium text-foreground">
          <Layers className="size-4 text-muted-foreground" />
          {b.from} 的聊天记录
        </div>
        {b.head.map((h, i) => (
          <p key={i} className="truncate text-xs text-muted-foreground">
            {h.src}: {h.text}
          </p>
        ))}
        <p className="mt-1 border-t border-border pt-1 text-xs text-muted-foreground">共 {b.count} 条</p>
      </button>
      {open && (
        <Suspense fallback={null}>
          <BundleView b={b} via={via} onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </>
  );
}
