import { BookText, Brain, File, FileArchive, FileAudio, FileCode, FileImage, FileText, FileVideo, Folder, FolderLock, FolderOpen, Puzzle, ScrollText, type LucideIcon } from "lucide-react";

// 临时替身: HX-UI 的 FileIcon (@hx/ui/ui/file-icon) 发版前先画 lucide 图标, props 与它一致; 发版后删掉本文件
export type FileIconProps = { name: string; folder?: boolean; open?: boolean; size?: number; kind?: "skill" | "memory" | "wiki" | "context" | (string & {}) };

const KIND: Record<string, LucideIcon> = { skill: Puzzle, memory: Brain, wiki: BookText, context: ScrollText };
const EXT: [RegExp, LucideIcon][] = [
  [/\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i, FileImage],
  [/\.(mp4|mov|webm|mkv|avi)$/i, FileVideo],
  [/\.(mp3|wav|ogg|flac|m4a)$/i, FileAudio],
  [/\.(zip|tar|gz|tgz|7z|rar|xz)$/i, FileArchive],
  [/\.(ts|tsx|js|mjs|jsx|json|ya?ml|toml|sh|py|go|rs|kt|java|c|cpp|h|css|html)$/i, FileCode],
  [/\.(md|markdown|txt|log|pdf|csv|docx?)$/i, FileText],
];

export function FileIcon({ name, folder, open, size = 16, kind }: FileIconProps) {
  const Icon = folder ? (kind === "context" ? FolderLock : open ? FolderOpen : Folder) : ((kind && KIND[kind]) ?? EXT.find(([re]) => re.test(name))?.[1] ?? File);
  return <Icon size={size} aria-hidden />;
}
