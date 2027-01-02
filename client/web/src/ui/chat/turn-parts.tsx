import type { MsgCardMedia } from "@hx-aioa/protocol";
import { Spin } from "@hx/ui/ui/spin";
import { Download } from "lucide-react";
import { useState } from "react";
import { currentUser } from "../../core/auth";
import { openFile } from "../../core/files";
import { KIT_ALBUM_MAX, KitAlbum, KitImageViewer, kitToast, type KitAlbumTile } from "../kit";
import { PersonAvatar } from "../people/PersonAvatar";
import { CONV_AVATAR_PX } from "../chat-view";
import { CloudMediaView } from "../cloudagent/Messages";
import { FileView, useMediaSrcs } from "../MessageParts";

// 回合块里的附件与补充 (#687 #805 #29821, 从 MsgCard.tsx 搬出, 画法不变): 存成群文件的照群图片 / 文件画, 连着的图成宫格; 补充靠右画成自己的气泡
const MEDIA_WAIT = "正在取";
const MEDIA_GONE = "没取到";
const TURN_INSERT = "补充";
const TURN_INSERT_WHO = "有人";

/** 回合卡里的一个附件: 存成群文件的照群图片 / 文件画, 还在取的转圈占位, 取不到的只写名字; 图的说明写在下面。 */
function TurnMedia({ x }: { x: MsgCardMedia }) {
  const name = x.name || (x.kind === "image" ? "图片" : "文件");
  const face = x.file ? (
    <FileView file={x.file} />
  ) : x.url ? (
    <CloudMediaView x={x} />
  ) : (
    <div className="flex h-24 w-40 min-w-0 flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-sem-border px-3 text-xs text-sem-text-muted">
      {x.wait && <Spin />}
      <span className="max-w-full truncate" title={name}>
        {name}
      </span>
      <span>{x.wait ? MEDIA_WAIT : MEDIA_GONE}</span>
    </div>
  );
  if (!x.caption) return face;
  return (
    <figure className="flex min-w-0 flex-col gap-1">
      {face}
      <figcaption className="max-w-64 truncate px-0.5 text-xs text-sem-text-muted">{x.caption}</figcaption>
    </figure>
  );
}

const tileKey = (m: MsgCardMedia, i: number): string => m.file?.id ?? m.url ?? m.id ?? `${i}`;

/** 连着的几张图聚成宫格 (2 张并排, 3 到 4 张 2x2, 更多 +N), 说明在格下; 点开看大图, 左右翻这一组, 群文件可保存。 */
function TurnAlbum({ media }: { media: MsgCardMedia[] }) {
  const srcs = useMediaSrcs(media.map((m, i) => ({ key: tileKey(m, i), fileId: m.file?.id, url: m.url })));
  const [at, setAt] = useState<number | null>(null);
  const tiles: KitAlbumTile[] = media.map((m, i) => {
    const key = tileKey(m, i);
    const has = Boolean(m.file || m.url);
    return { key, src: has ? srcs[key] : m.wait ? undefined : null, alt: m.file?.name ?? m.name ?? "图片", caption: m.caption, wait: m.wait, note: has ? undefined : m.wait ? MEDIA_WAIT : MEDIA_GONE };
  });
  const save = (i: number) => {
    const f = media[i]?.file;
    if (f) void openFile(f.id, f.name).catch((e: Error) => kitToast.error(e.message));
  };
  return (
    <>
      <KitAlbum tiles={tiles} max={KIT_ALBUM_MAX} onOpen={setAt} className="w-96 max-w-full" />
      {at !== null && (
        <KitImageViewer
          open
          images={tiles.map((t) => ({ src: t.src, alt: t.caption ?? t.alt }))}
          index={at}
          onClose={() => setAt(null)}
          gone={MEDIA_GONE}
          actions={[{ label: "保存", icon: <Download />, onSelect: save }]}
        />
      )}
    </>
  );
}

/** 一个附件部件按顺序切段: 连着两张以上的图成一组宫格, 其余 (单张图, 文件) 照原样。 */
function mediaRuns(media: MsgCardMedia[]): MsgCardMedia[][] {
  const out: MsgCardMedia[][] = [];
  for (const m of media) {
    const last = out[out.length - 1];
    if (m.kind === "image" && last?.[0]?.kind === "image") last.push(m);
    else out.push([m]);
  }
  return out;
}

export function TurnMediaPart({ media }: { media: MsgCardMedia[] }) {
  return (
    <div className="flex min-w-0 flex-col items-start gap-2">
      {mediaRuns(media).map((run, i) => (run.length > 1 ? <TurnAlbum key={i} media={run} /> : <TurnMedia key={tileKey(run[0]!, i)} x={run[0]!} />))}
    </div>
  );
}

// 主人在回合中途的补充 (#805 #827): 靠右画成和自己发言同色的气泡, 头行 "名字 补充"; 气泡旁画补充人头像 (#29821, 同群里自己发言), 旧卡没 uid 时按主人 (补充多是主人发的)
export function TurnInsert({ p }: { p: { by?: string; uid?: string; text: string } }) {
  const name = p.by || TURN_INSERT_WHO;
  const uid = p.uid ?? currentUser()?.id;
  return (
    <div className="flex min-w-0 items-start justify-end gap-2 self-stretch" data-slot="turn-insert">
      <div className="flex min-w-0 flex-1 flex-col items-end gap-1">
        <span className="flex items-center gap-2 text-[11px] leading-none text-sem-text-muted">
          <span className="font-medium text-sem-text">{name}</span>
          <span>{TURN_INSERT}</span>
        </span>
        <p data-mine="" className="aioa-msg-bubble max-w-[85%] px-3.5 py-2 text-sm leading-relaxed whitespace-pre-wrap break-words">
          {p.text}
        </p>
      </div>
      {uid && (
        <span className="shrink-0" data-slot="turn-insert-avatar">
          <PersonAvatar uid={uid} name={name} size={CONV_AVATAR_PX} />
        </span>
      )}
    </div>
  );
}
