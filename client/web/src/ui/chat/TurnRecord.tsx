import { isCloudMediaHubUrl, PATH_CHAT_TURN_RECORD, TURN_RECORD_TITLE, type MsgCardPart, type MsgCardStep, type TurnRecord } from "@hx-aioa/protocol";
import { ToolCall, type ToolStatus } from "@hx/ui/agent";
import { Download } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../../core/auth";
import { openFile } from "../../core/files";
import { openHubMedia } from "../../core/hubmedia";
import { useNow } from "../agent/gui/parts";
import { CloudMediaView } from "../cloudagent/Messages";
import { KIT_ALBUM_MAX, KitAlbum, KitGlow, KitImageViewer, KitLoading, KitNotice, KitOverlay, kitToast, type KitAlbumTile } from "../kit";
import { FileView, useMediaSrcs } from "../MessageParts";
import { MessageText } from "./MessageText";
import { recordImages, turnRecordView, type RecordMedia, type RecordRow } from "./turn-record";

const STEP_STATUS: Record<MsgCardStep["status"], ToolStatus> = { running: "running", done: "success", error: "error" };
const RECORD_OWNER = "接入人";
const IMAGE_GONE = "没取到";
const NOW_TICK_MS = 30_000;

/** 存成群文件的用群文件, 其余用网关地址 (Hub 代理要带凭据取, 直链原样)。 */
const srcItem = (m: RecordMedia) => ({ key: m.key, fileId: m.file?.id, url: m.url });

function saveMedia(m: RecordMedia | undefined): void {
  if (!m) return;
  const p = m.file ? openFile(m.file.id, m.file.name) : m.url ? (isCloudMediaHubUrl(m.url) ? openHubMedia(m.url) : Promise.resolve(void window.open(m.url, "_blank", "noopener"))) : null;
  void p?.catch((e: Error) => kitToast.error(e.message));
}

/** 一条记录里的附件: 图排成宫格 (1 张单独一格), 点开在整回合的图里左右翻; 文件照群文件 / 云 Agent 附件画。 */
function RowMedia({ row, from, srcs, onOpen }: { row: RecordRow; from: number; srcs: Record<string, string | null>; onOpen: (i: number) => void }) {
  const pics = row.media.filter((m) => m.image);
  const files = row.media.filter((m) => !m.image);
  const tiles: KitAlbumTile[] = pics.map((m) => ({ key: m.key, src: m.file || m.url ? srcs[m.key] : null, alt: m.name, note: m.file || m.url ? undefined : IMAGE_GONE }));
  return (
    <div className="flex min-w-0 flex-col items-start gap-2" data-slot="record-media">
      {tiles.length > 0 && <KitAlbum tiles={tiles} max={KIT_ALBUM_MAX} onOpen={(i) => onOpen(from + i)} className={tiles.length > 1 ? "w-80 max-w-full" : "w-48 max-w-full"} />}
      {files.map((m) => (m.file ? <FileView key={m.key} file={m.file} /> : <CloudMediaView key={m.key} x={{ kind: "file", name: m.name, ...(m.url ? { url: m.url } : {}), ...(m.mime ? { mime: m.mime } : {}), ...(m.size !== undefined ? { size: m.size } : {}) }} />))}
    </div>
  );
}

/**
 * 执行记录 (#712, 切点 ui.chat.turn.record): 只看这张卡的这一回合 (服务端标 mine 的条目), 按时间排: 谁说的, 正文, 操作, 图片与文件;
 * 图片是缩略图, 点开 KitImageViewer 左右翻这一回合的全部图并可保存。能看的人由服务端判 (切点 agent.turn.record)。
 */
/** time: 卡上的时间写法 (MsgCard 的 turnTime), 记录与卡同一种。 */
export function TurnRecordView({ channel, seq, parts, time, onClose }: { channel: string; seq: number; parts: readonly MsgCardPart[]; time: (at: number, now: number) => string; onClose: () => void }) {
  const [rec, setRec] = useState<TurnRecord | null>(null);
  const [err, setErr] = useState("");
  const [at, setAt] = useState<number | null>(null);
  const now = useNow(NOW_TICK_MS);
  useEffect(() => {
    let on = true;
    api<TurnRecord>(PATH_CHAT_TURN_RECORD.replace("{channel}", encodeURIComponent(channel)).replace("{seq}", String(seq))).then(
      (r) => on && setRec(r),
      (e: Error) => on && setErr(e.message),
    );
    return () => void (on = false);
  }, [channel, seq]);
  const view = rec ? turnRecordView(rec, parts) : null;
  const { images, from } = recordImages(view?.rows ?? []);
  const srcs = useMediaSrcs(images.map(srcItem));
  const desc = rec ? `只看这一回合 · ${rec.agent} 在网关里的对话${rec.owner ? `, ${rec.owner} 接入` : ""}` : undefined;
  return (
    <KitOverlay open onClose={onClose} kind="drawer" size="lg" title={TURN_RECORD_TITLE} description={desc}>
      {err ? (
        <KitNotice tone="danger">{err}</KitNotice>
      ) : !rec || !view ? (
        <KitLoading />
      ) : view.empty ? (
        <KitNotice tone="primary">{view.empty}</KitNotice>
      ) : (
        <ol className="flex min-w-0 flex-col gap-4" data-slot="turn-record">
          {view.rows.map((it) => (
            <li key={it.id} className="flex min-w-0 flex-col gap-1.5 border-l-2 border-sem-border pl-3">
              <div className="flex items-center gap-2 text-xs text-sem-text-muted">
                <span className="font-medium text-sem-text">{it.role === "user" ? rec.owner || RECORD_OWNER : rec.agent}</span>
                {it.at > 0 && <span className="tabular-nums">{time(it.at, now)}</span>}
              </div>
              {it.text.trim() && <MessageText text={it.text} />}
              {it.steps?.map((s, i) => <ToolCall key={i} className="w-fit max-w-full" call={{ id: `${it.id}-${i}`, name: s.name, status: STEP_STATUS[s.status], ...(s.summary ? { output: s.summary } : {}) }} />)}
              {it.media.length > 0 && <RowMedia row={it} from={from[it.id] ?? 0} srcs={srcs} onOpen={setAt} />}
              {it.live && (
                <KitGlow trigger="always" look="ink" className="w-fit text-xs">
                  {it.live}
                </KitGlow>
              )}
            </li>
          ))}
        </ol>
      )}
      {at !== null && (
        <KitImageViewer
          open
          images={images.map((m) => ({ src: m.file || m.url ? srcs[m.key] : null, alt: m.name }))}
          index={at}
          onClose={() => setAt(null)}
          gone={IMAGE_GONE}
          actions={[{ label: "保存", icon: <Download />, onSelect: (i) => saveMedia(images[i]) }]}
        />
      )}
    </KitOverlay>
  );
}
