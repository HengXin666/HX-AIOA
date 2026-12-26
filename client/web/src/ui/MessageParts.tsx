import { BUNDLE_VIA_DEPTH, fileSizeText, isCloudMediaHubUrl, MENTION_STOP_CHARS, type BundleInfo, type FileRef } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Download, ExternalLink, File as FileIcon, Layers, Maximize2 } from "lucide-react";
import { createContext, lazy, Suspense, useContext, useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { kitToast } from "./kit/feedback";
import { downloadFile, fileUrl, openFile } from "../core/files";
import { hubBlob, MEDIA_GONE, openHubMedia, useMediaSrc } from "../core/hubmedia";
import { EXTERNAL } from "../core/constants";
import { KitImageViewer, KitOverlay, type KitViewerAction } from "./kit";

const BundleView = lazy(() => import("./chat/BundleView"));

const URL_RE = /(https?:\/\/[^\s<>"']+)/g;
/** 方括号里要转义的字 (MENTION_STOP_CHARS 进字符类用)。 */
export const classEscape = (s: string): string => s.replace(/[\]\\^-]/g, "\\$&");
// @ 到空白或标点为止 (同服务端 textMentions 的 MENTION_STOP_CHARS, #1781); 全角 ＠ 同 @
export const MENTION_RE = new RegExp(`([@＠][^\\s@＠${classEscape(MENTION_STOP_CHARS)}]+)`, "g");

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
        <KitOverlay open onClose={() => setFull(false)} size="full" title="卡片" bodyClass="flex-1">
          <iframe title="卡片全屏" sandbox={HTML_SANDBOX} srcDoc={doc} className={`min-h-0 flex-1 ${HTML_FRAME}`} />
        </KitOverlay>
      )}
    </div>
  );
}

// 同一会话里的图片 (按消息顺序), 查看器据此左右翻; 会话外 (转发记录等) 没有时只看这一张
export const ChatImages = createContext<FileRef[]>([]);

export const isImage = (f: FileRef) => f.mime.startsWith("image/");

const shown = (src: string | null | false): string | null | undefined => (src === false ? null : src || undefined);

/** 按 ChatImages 左右翻的看大图; extra 是底部 "保存" 之外的动作 (群相册的 "在聊天中查看")。 */
export function GalleryViewer({ start, onClose, extra = [] }: { start: FileRef; onClose: () => void; extra?: KitViewerAction[] }) {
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
      actions={[...extra, { label: "保存", icon: <Download />, onSelect: (i) => open(all[i]!) }]}
    />
  );
}

/** 按地址看大图 (云 Agent 图片): Hub 代理地址带凭证取成 blob; 底部可新标签页打开原图。 */
export function MediaViewer({ url, name, onClose }: { url: string; name: string; onClose: () => void }) {
  const src = shown(useMediaSrc(url));
  const tab = () => (isCloudMediaHubUrl(url) ? void openHubMedia(url).catch((err: Error) => kitToast.error(err.message)) : void window.open(url, "_blank", "noopener"));
  return <KitImageViewer open images={[{ src, alt: name }]} onClose={onClose} gone={MEDIA_GONE} actions={[{ label: "新标签页打开", icon: <ExternalLink />, onSelect: tab }]} />;
}

/** 一组图的地址 (宫格用): 群文件换带票据的下载地址, Hub 代理取成 blob; 按 key 给, 还没取到不在表里, 取不到是 null。 */
export type MediaSrcItem = { key: string; fileId?: string; url?: string };
export function useMediaSrcs(items: MediaSrcItem[]): Record<string, string | null> {
  const [srcs, setSrcs] = useState<Record<string, string | null>>({});
  const keys = items.map((x) => x.key).join("|");
  useEffect(() => {
    let live = true;
    for (const x of items) {
      const p = x.fileId ? fileUrl(x.fileId) : x.url ? (isCloudMediaHubUrl(x.url) ? hubBlob(x.url) : Promise.resolve(x.url)) : null;
      void p?.then((u) => live && setSrcs((s) => ({ ...s, [x.key]: u })));
    }
    return () => {
      live = false;
    };
    // keys 已涵盖 items 的变化
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys]);
  return srcs;
}

// 文件大小两端同一套写法 (协议 fileSizeText, 安卓 proto MsgCard.kt fileSizeText)
export { fileSizeText as sizeText };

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
  // 点卡片新标签页打开, 右侧下载键按原名存到本机 (同安卓文件卡)
  return (
    <div className={`${FILE_CARD} pr-1`}>
      <button type="button" onClick={() => open(file)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
        <FileFace name={file.name} sub={fileSizeText(file.size)} />
      </button>
      <Button size="icon-sm" variant="ghost" aria-label={`下载 ${file.name}`} title="下载" onClick={() => void downloadFile(file.id, file.name).catch((e: Error) => kitToast.error(e.message))}>
        <Download />
      </Button>
    </div>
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
