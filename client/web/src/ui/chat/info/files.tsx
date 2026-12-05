import type { FileRef } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Item, ItemActions, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemTitle, ItemTrigger } from "@hx/ui/ui/item";
import { File, FileArchive, FileAudio, FileImage, FileText, FileVideo, FolderOpen, MessageSquareText } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useChats } from "../../../app/hooks";
import { nav } from "../../../app/router";
import { chats } from "../../../core/chats";
import { openFile } from "../../../core/files";
import { shortTime } from "../../ChatList";
import { KitBlock, KitQuiet } from "../../kit";
import { sizeText } from "../../MessageParts";
import { filesOf, type GroupFile } from "./model";

const EMPTY = "还没有人发过文件";

/** 群文件: 本群已加载的消息里带附件的 (服务端没有按附件列的接口, 与安卓群文件同源); more 表示更早的消息还没取。 */
export function useGroupFiles(channel: string): { files: GroupFile<FileRef>[]; more: boolean } {
  useChats();
  const t = chats.thread(channel);
  useEffect(() => {
    if (!chats.thread(channel)?.synced) void chats.loadThread(channel).catch(() => undefined);
  }, [channel]);
  return { files: filesOf(t?.items ?? []) as GroupFile<FileRef>[], more: Boolean(t?.more) };
}

function FaceIcon({ mime }: { mime: string }) {
  if (mime.startsWith("image/")) return <FileImage />;
  if (mime.startsWith("video/")) return <FileVideo />;
  if (mime.startsWith("audio/")) return <FileAudio />;
  if (mime.startsWith("text/") || mime.includes("pdf") || mime.includes("json")) return <FileText />;
  if (/zip|tar|gzip|compressed|7z|rar/.test(mime)) return <FileArchive />;
  return <File />;
}

const open = (f: FileRef) => void openFile(f.id, f.name).catch((e: Error) => toast.error(e.message));

/** 一个文件: 点开下载 / 预览, 右侧去聊天里看那一条。 */
export function FileRow({ channel, g, compact }: { channel: string; g: GroupFile<FileRef>; compact?: boolean }) {
  return (
    <Item size={compact ? "sm" : "default"}>
      <ItemMedia variant="icon">
        <FaceIcon mime={g.file.mime} />
      </ItemMedia>
      <ItemContent>
        <ItemTitle title={g.file.name}>
          <ItemTrigger onClick={() => open(g.file)}>{g.file.name}</ItemTrigger>
        </ItemTitle>
        <ItemDescription>{compact ? `${sizeText(g.file.size)} · ${g.from}` : `${sizeText(g.file.size)} · ${g.from} · ${shortTime(g.ts)}`}</ItemDescription>
      </ItemContent>
      <ItemActions>
        <Button size="icon-xs" variant="ghost" aria-label="在聊天中查看" title="在聊天中查看" onClick={() => nav("chat", channel, String(g.seq))}>
          <MessageSquareText />
        </Button>
      </ItemActions>
    </Item>
  );
}

export function FileList({ channel, files, compact }: { channel: string; files: GroupFile<FileRef>[]; compact?: boolean }) {
  return (
    <ItemGroup size={compact ? "sm" : "default"} className="-mx-2">
      {files.map((g) => (
        <FileRow key={g.file.id} channel={channel} g={g} compact={compact} />
      ))}
    </ItemGroup>
  );
}

/** 子页 files: 全部群文件; 更早的消息按需往前取。 */
export function FilesPage({ channel }: { channel: string }) {
  const { files, more } = useGroupFiles(channel);
  const [busy, setBusy] = useState(false);
  const older = () => {
    setBusy(true);
    void chats
      .loadThread(channel)
      .catch((e: Error) => toast.error(e.message))
      .finally(() => setBusy(false));
  };
  return (
    <KitBlock title="群文件" icon={<FolderOpen />} count={files.length} hint="群里发过的文件, 新的在前">
      {files.length ? <FileList channel={channel} files={files} /> : <KitQuiet icon={<FolderOpen />}>{EMPTY}</KitQuiet>}
      {more && (
        <Button size="sm" variant="ghost" className="w-full" disabled={busy} onClick={older}>
          {busy ? "正在取更早的消息" : "从更早的消息里找"}
        </Button>
      )}
    </KitBlock>
  );
}

export { EMPTY as FILES_EMPTY };
