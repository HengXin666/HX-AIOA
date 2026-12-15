import type { MsgCard, MsgCardFace, MsgCardMedia, MsgCardPart, MsgCardStep } from "@hx-aioa/protocol";
import { ToolCall, type ToolStatus } from "@hx/ui/agent";
import { Button } from "@hx/ui/ui/button";
import { Spin } from "@hx/ui/ui/spin";
import { Download } from "lucide-react";
import { type ReactNode, useState } from "react";
import { openFile } from "../../core/files";
import { KIT_ALBUM_MAX, KitAgentCard, KitAlbum, KitChevron, KitFold, KitGlow, KitImageViewer, KitNotice, kitToast, type KitAlbumTile } from "../kit";
import { CloudMediaView } from "../cloudagent/Messages";
import { FileView, useMediaSrcs } from "../MessageParts";
import { MessageText } from "./MessageText";

// 聚合卡片 (#685, 切点 ui.message.card): 一轮回复按顺序画: 正文, 折叠的操作, 图片与文件, 提示; 与安卓 chat/MsgCardView.kt 同排法
// 带 face 的是回合卡 (#687): 整块画成 Agent 卡 (色条, 卡头状态, 常驻正文, 进行中一行, 小事实); 排序, 折叠, 状态与小事实都由服务端算好, 这里只读字段
const STEP_STATUS: Record<MsgCardStep["status"], ToolStatus> = { running: "running", done: "success", error: "error" };
const MEDIA_WAIT = "正在取";
const MEDIA_GONE = "没取到";

function stepSummary(steps: MsgCardStep[]): string | undefined {
  const running = steps.filter((s) => s.status === "running").length;
  const failed = steps.filter((s) => s.status === "error").length;
  return running ? `${running} 步进行中` : failed ? `${failed} 步出错` : undefined;
}

/** 服务端标了 fold 的长正文: 收起时露前几行, 底部 展开全文 / 收起。 */
function FoldText({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <div className={open ? "min-w-0" : "line-clamp-6 min-w-0"}>
        <MessageText text={text} />
      </div>
      <Button variant="ghost" size="xs" className="-ml-2 text-sem-text-muted" onClick={() => setOpen(!open)}>
        <KitChevron open={open} />
        {open ? "收起" : "展开全文"}
      </Button>
    </div>
  );
}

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

function TurnMediaPart({ media }: { media: MsgCardMedia[] }) {
  return (
    <div className="flex min-w-0 flex-col items-start gap-2">
      {mediaRuns(media).map((run, i) => (run.length > 1 ? <TurnAlbum key={i} media={run} /> : <TurnMedia key={tileKey(run[0]!, i)} x={run[0]!} />))}
    </div>
  );
}

function Part({ p, turn }: { p: MsgCardPart; turn: boolean }) {
  switch (p.type) {
    case "markdown":
      return p.fold ? <FoldText text={p.text} /> : <MessageText text={p.text} />;
    case "steps":
      return (
        <KitFold title={`${p.steps.length} 步操作`} summary={stepSummary(p.steps)}>
          <div className="flex min-w-0 flex-col gap-1.5">
            {p.steps.map((s, i) => (
              <ToolCall key={i} call={{ id: `s${i}`, name: s.name, status: STEP_STATUS[s.status], ...(s.summary ? { output: s.summary } : {}) }} />
            ))}
          </div>
        </KitFold>
      );
    case "media":
      return turn ? (
        <TurnMediaPart media={p.media} />
      ) : (
        <div className="flex min-w-0 flex-wrap items-start gap-2">
          {p.media.map((x, i) => (
            <CloudMediaView key={i} x={x} />
          ))}
        </div>
      );
    case "note":
      return <KitNotice tone={p.tone === "danger" ? "danger" : "primary"}>{p.text}</KitNotice>;
  }
}

/** 回合卡 (#687, 切点 ui.message.card): 卡顶是引用 (回的哪条), 卡头是这回合回的那句与状态词, 正文按网关原始顺序, 进行中时底部一行流光说明, 小事实收尾。 */
function TurnCardView({ card, face, quote }: { card: MsgCard; face: MsgCardFace; quote?: ReactNode }) {
  return (
    <div className="w-[34rem] max-w-full" data-slot="turn-card">
      <KitAgentCard
        quote={quote}
        title={face.title}
        state={{ label: face.state.label, tone: face.state.tone, live: !!face.live }}
        series={face.series}
        facts={face.facts}
        body={card.parts.map((p, i) => (
          <Part key={i} p={p} turn />
        ))}
        now={
          face.live
            ? {
                text: (
                  <KitGlow trigger="always" look="ink">
                    {face.live}
                  </KitGlow>
                ),
              }
            : undefined
        }
      />
    </div>
  );
}

/** quote: 回合卡把引用块画在卡顶 (群聊 MessageItem 给, 不再画在卡外)。 */
export function MsgCardView({ card, quote }: { card: MsgCard; quote?: ReactNode }) {
  if (card.face) return <TurnCardView card={card} face={card.face} quote={quote} />;
  if (!card.parts.length) return null;
  return (
    <div className="mt-1.5 flex min-w-0 flex-col gap-2">
      {card.parts.map((p, i) => (
        <Part key={i} p={p} turn={false} />
      ))}
    </div>
  );
}
