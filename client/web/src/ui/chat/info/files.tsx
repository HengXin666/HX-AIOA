import { POINT_INFO_ALBUM, POINT_INFO_FILES, type FileRef } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { File, FileArchive, FileAudio, FileImage, FileText, FileVideo, FolderOpen, Images, MessageSquareText } from "lucide-react";
import { useEffect, useState } from "react";
import { kitToast } from "../../kit/feedback";
import { useChats } from "../../../app/hooks";
import { NavLink } from "../../../app/nav-link";
import { link, nav } from "../../../app/router";
import { chats } from "../../../core/chats";
import { openFile } from "../../../core/files";
import { shortTime } from "../../ChatList";
import { KitAlbum, KitQuiet, KitRow, KitRowGroup, KitSegment } from "../../kit";
import { ChatImages, GalleryViewer, sizeText, useMediaSrcs } from "../../MessageParts";
import { useSpaceTree } from "../../../core/space";
import { ScopedFiles, useSpaceUrl } from "./space";
import { filesOf, photosOf, type GroupFile } from "./model";

const EMPTY = "还没有人发过文件";
const ALBUM_EMPTY = "还没有人发过图片";
const IN_CHAT = "在聊天中查看";

/** 群文件与群相册: 本群已加载的消息里带附件的 (服务端没有按附件列的接口, 与安卓同源), 图片只在 photos; more 表示更早的消息还没取。 */
export function useGroupFiles(channel: string): { files: GroupFile<FileRef>[]; photos: GroupFile<FileRef>[]; more: boolean } {
  useChats();
  const t = chats.thread(channel);
  useEffect(() => {
    if (!chats.thread(channel)?.synced) void chats.loadThread(channel).catch(() => undefined);
  }, [channel]);
  const items = t?.items ?? [];
  return { files: filesOf(items) as GroupFile<FileRef>[], photos: photosOf(items) as GroupFile<FileRef>[], more: Boolean(t?.more) };
}

/** 更早的消息按需往前取 (群文件与群相册共用)。 */
function Older({ channel }: { channel: string }) {
  const [busy, setBusy] = useState(false);
  const older = () => {
    setBusy(true);
    void chats
      .loadThread(channel)
      .catch((e: Error) => kitToast.error(e.message))
      .finally(() => setBusy(false));
  };
  return (
    <Button size="sm" variant="ghost" className="w-full" disabled={busy} onClick={older}>
      {busy ? "正在取更早的消息" : "从更早的消息里找"}
    </Button>
  );
}

function FaceIcon({ mime }: { mime: string }) {
  if (mime.startsWith("image/")) return <FileImage />;
  if (mime.startsWith("video/")) return <FileVideo />;
  if (mime.startsWith("audio/")) return <FileAudio />;
  if (mime.startsWith("text/") || mime.includes("pdf") || mime.includes("json")) return <FileText />;
  if (/zip|tar|gzip|compressed|7z|rar/.test(mime)) return <FileArchive />;
  return <File />;
}

const open = (f: FileRef) => void openFile(f.id, f.name).catch((e: Error) => kitToast.error(e.message));

/** 一个文件: 点开下载 / 预览, 右侧去聊天里看那一条。 */
export function FileRow({ channel, g, compact }: { channel: string; g: GroupFile<FileRef>; compact?: boolean }) {
  return (
    <KitRow
      size={compact ? "sm" : "default"}
      title={g.file.name}
      media={<FaceIcon mime={g.file.mime} />}
      icon
      onOpen={() => open(g.file)}
      sub={compact ? `${sizeText(g.file.size)} · ${g.from}` : `${sizeText(g.file.size)} · ${g.from} · ${shortTime(g.ts)}`}
      lines={1}
      reveal="hover"
      actions={
        // 整行点开文件; 行尾写明 "在聊天中查看" (右栏窄, 只留图标与悬停提示)
        compact ? (
          <Button size="icon-xs" variant="ghost" aria-label={IN_CHAT} title={IN_CHAT} asChild>
            <NavLink href={link("chat", channel, String(g.seq))}>
              <MessageSquareText />
            </NavLink>
          </Button>
        ) : (
          <Button size="xs" variant="ghost" asChild>
            <NavLink href={link("chat", channel, String(g.seq))}>{IN_CHAT}</NavLink>
          </Button>
        )
      }
    />
  );
}

export function FileList({ channel, files, compact }: { channel: string; files: GroupFile<FileRef>[]; compact?: boolean }) {
  return (
    <KitRowGroup empty={false}>
      {files.map((g) => (
        <FileRow key={g.file.id} channel={channel} g={g} compact={compact} />
      ))}
    </KitRowGroup>
  );
}

/** 子页的说明行: 顶栏已有标题, 这里只写张数与排序 (#691 盲审: 不再套同名卡片头)。 */
const Hint = ({ children }: { children: string }) => <p className="text-xs text-muted-foreground tabular-nums">{children}</p>;

/** 聊天附件: 本群消息里发过的文件, 不含图片; 更早的消息按需往前取。 */
function ChatFiles({ channel }: { channel: string }) {
  const { files, more } = useGroupFiles(channel);
  return (
    <>
      <Hint>{files.length ? `${files.length} 个 · 新的在前; 图片在群相册` : "图片在群相册"}</Hint>
      {files.length ? <FileList channel={channel} files={files} /> : <KitQuiet icon={<FolderOpen />}>{EMPTY}</KitQuiet>}
      {more && <Older channel={channel} />}
    </>
  );
}

/** 子页 files (切点 ui.chat.info.files, #2263): 作用域文件 (skill, 记忆, 文档, 规章) 为主, 聊天附件是另一个分段; 树打开时取一次。 */
export function FilesPage({ channel, context, owner }: { channel: string; context?: boolean; owner?: boolean }) {
  const { tree, err, reload, set } = useSpaceTree(channel);
  const { files } = useGroupFiles(channel);
  const url = useSpaceUrl(true);
  const views = [
    { value: "space" as const, label: `作用域文件${tree?.files.length ? ` ${tree.files.length}` : ""}` },
    { value: "chat" as const, label: `聊天附件${files.length ? ` ${files.length}` : ""}` },
  ];
  return (
    <div className="flex flex-col gap-3" data-point={POINT_INFO_FILES} data-files-view={url.view}>
      <KitSegment label="文件种类" options={views} value={url.view} onChange={(v) => url.set({ view: v, open: null, mode: null })} fill />
      {url.view === "chat" ? <ChatFiles channel={channel} /> : <ScopedFiles channel={channel} tree={tree} err={err} reload={reload} onTree={set} context={Boolean(context)} owner={Boolean(owner)} />}
    </div>
  );
}

/** 子页 album (切点 ui.chat.info.album, #691): 群相册, 群里发过的图片按新到旧排成网格; 点开看大图可左右翻, 底部 "在聊天中查看" 回到那一条。 */
export function AlbumPage({ channel }: { channel: string }) {
  const { photos, more } = useGroupFiles(channel);
  const [at, setAt] = useState<number | null>(null);
  const srcs = useMediaSrcs(photos.map((g) => ({ key: g.file.id, fileId: g.file.id })));
  const cur = at === null ? undefined : photos[at];
  const back = { label: IN_CHAT, icon: <MessageSquareText />, onSelect: (i: number) => (setAt(null), nav("chat", channel, String(photos[i]!.seq))) };
  return (
    <div className="flex flex-col gap-3" data-point={POINT_INFO_ALBUM}>
      {photos.length > 0 && <Hint>{`${photos.length} 张 · 新的在前`}</Hint>}
      {photos.length ? (
        <ChatImages.Provider value={photos.map((g) => g.file)}>
          <KitAlbum cols={4} tiles={photos.map((g) => ({ key: g.file.id, src: srcs[g.file.id], alt: g.file.name }))} onOpen={setAt} />
          {cur && <GalleryViewer start={cur.file} onClose={() => setAt(null)} extra={[back]} />}
        </ChatImages.Provider>
      ) : (
        <KitQuiet icon={<Images />}>{ALBUM_EMPTY}</KitQuiet>
      )}
      {more && <Older channel={channel} />}
    </div>
  );
}

export { EMPTY as FILES_EMPTY };
