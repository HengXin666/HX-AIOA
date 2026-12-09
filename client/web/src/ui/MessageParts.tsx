import { BUNDLE_VIA_DEPTH, isCloudMediaHubUrl, type BundleInfo, type FileRef } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@hx/ui/ui/dialog";
import { Download, ExternalLink, File as FileIcon, Layers, Maximize2 } from "lucide-react";
import { createContext, lazy, Suspense, useContext, useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { kitToast } from "./kit/feedback";
import { fileUrl, openFile } from "../core/files";
import { MEDIA_GONE, openHubMedia, useMediaSrc } from "../core/hubmedia";
import { EXTERNAL } from "../core/constants";
import { KitImageViewer } from "./kit";

const BundleView = lazy(() => import("./chat/BundleView"));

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

const HTML_SANDBOX = "allow-popups allow-popups-to-escape-sandbox";
const HTML_FRAME = "w-full rounded-lg border border-border bg-background";

// HTML 卡片: 沙箱 iframe, 不给脚本; 链接从新标签页打开; 右上 "全屏" 在弹层里看完整内容 (对照安卓 HtmlCard)
export function HtmlCard({ html }: { html: string }) {
  const [full, setFull] = useState(false);
  const doc = `<!doctype html><meta charset="utf-8"><base target="_blank"><style>body{margin:0;font:14px system-ui;color-scheme:light dark}img{max-width:100%}</style>${html}`;
  return (
    <div className="relative w-full max-w-xl">
      <iframe title="卡片" sandbox={HTML_SANDBOX} srcDoc={doc} className={`h-64 ${HTML_FRAME}`} loading="lazy" />
      <Button size="icon-sm" variant="secondary" aria-label="全屏查看" title="全屏查看" className="absolute top-1.5 right-1.5" onClick={() => setFull(true)}>
        <Maximize2 />
      </Button>
      {full && (
        <Dialog open onOpenChange={(o) => !o && setFull(false)}>
          <DialogContent className="flex h-[90vh] w-[92vw] max-w-[92vw] flex-col gap-2 p-3 sm:max-w-[92vw]">
            <DialogTitle className="pr-8 text-sm">卡片</DialogTitle>
            <DialogDescription className="sr-only">卡片完整内容, 链接从新标签页打开</DialogDescription>
            <iframe title="卡片全屏" sandbox={HTML_SANDBOX} srcDoc={doc} className={`min-h-0 flex-1 ${HTML_FRAME}`} />
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

// 同一会话里的图片 (按消息顺序), 查看器据此左右翻; 会话外 (转发记录等) 没有时只看这一张
export const ChatImages = createContext<FileRef[]>([]);

export const isImage = (f: FileRef) => f.mime.startsWith("image/");

const shown = (src: string | null | false): string | null | undefined => (src === false ? null : src || undefined);

function GalleryViewer({ start, onClose }: { start: FileRef; onClose: () => void }) {
  const list = useContext(ChatImages);
  const all = list.some((f) => f.id === start.id) ? list : [start];
  const [at, setAt] = useState(() => all.findIndex((f) => f.id === start.id));
  const cur = all[Math.min(at, all.length - 1)]!;
  const [url, setUrl] = useState<{ id: string; url: string } | null>(null);
  useEffect(() => {
    let live = true;
    void fileUrl(cur.id).then((u) => live && u && setUrl({ id: cur.id, url: u }));
    return () => {
      live = false;
    };
  }, [cur.id]);
  const src = shown(useMediaSrc(url?.id === cur.id ? url.url : undefined));
  return (
    <KitImageViewer
      open
      images={all.map((f) => ({ src: f.id === cur.id ? src : undefined, alt: f.name }))}
      index={at}
      onIndex={setAt}
      onClose={onClose}
      gone={MEDIA_GONE}
      actions={[{ label: "保存", icon: <Download />, onSelect: (i) => open(all[i]!) }]}
    />
  );
}

/** 按地址看大图 (云 Agent 图片): Hub 代理地址带凭证取成 blob; 底部可新标签页打开原图。 */
export function MediaViewer({ url, name, onClose }: { url: string; name: string; onClose: () => void }) {
  const src = shown(useMediaSrc(url));
  const tab = () => (isCloudMediaHubUrl(url) ? void openHubMedia(url).catch((err: Error) => kitToast.error(err.message)) : void window.open(url, "_blank", "noopener"));
  return <KitImageViewer open images={[{ src, alt: name }]} onClose={onClose} gone={MEDIA_GONE} actions={[{ label: "新标签页打开", icon: <ExternalLink />, onSelect: tab }]} />;
}

export function sizeText(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

const open = (f: FileRef) => void openFile(f.id, f.name).catch((e: Error) => kitToast.error(e.message));

// 附件: 图片显示缩略图 (下载地址带票据, img 直接用), 点开在页内看大图, 可左右翻本会话的图片; 其他文件一张卡片, 点开在新标签页
export function FileView({ file }: { file: FileRef }) {
  const image = isImage(file);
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
            <GalleryViewer start={file} onClose={() => setBig(false)} />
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
  const onClick = hub ? (e: MouseEvent) => (e.preventDefault(), void openHubMedia(hub).catch((err: Error) => kitToast.error(err.message))) : undefined;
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
