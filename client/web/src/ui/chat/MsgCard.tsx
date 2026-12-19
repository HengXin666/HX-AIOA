import { POINT_TURN_THREAD, PATH_CHAT_TURN_RECORD, TURN_RECORD_NONE, TURN_RECORD_TITLE, TURN_UPDATED, turnAgo, turnEdited, turnStamp, type MsgCard, type MsgCardFace, type MsgCardMedia, type MsgCardPart, type MsgCardStep, type MsgCardTimes, type TurnRecord } from "@hx-aioa/protocol";
import { StateDot, ToolCall, type StateDotState, type ToolStatus } from "@hx/ui/agent";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Spin } from "@hx/ui/ui/spin";
import { Bell, Download, ScrollText, TriangleAlert } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { api } from "../../core/auth";
import { useChatLook } from "../../core/appearance";
import { LOCALE } from "../../core/constants";
import { openFile } from "../../core/files";
import { useNow } from "../agent/gui/parts";
import { KIT_ALBUM_MAX, KIT_TEXT, KitAlbum, KitChevron, KitFold, KitGlow, KitImageViewer, KitLoading, KitNotice, KitOverlay, kitToast, type KitAlbumTile, type KitTone } from "../kit";
import { CloudMediaView } from "../cloudagent/Messages";
import { FileView, useMediaSrcs } from "../MessageParts";
import { MessageText } from "./MessageText";

// 聚合卡片 (#685, 切点 ui.message.card): 一轮回复按顺序画: 正文, 折叠的操作, 图片与文件, 提示; 与安卓 chat/MsgCardView.kt 同排法
// 带 face 的是回合卡 (#687): 卡头 (引用, 状态, 更新于, 执行记录) 下面每段是一条子消息气泡 (#782); 排序, 折叠, 状态与小事实都由服务端算好, 这里只读字段
const STEP_STATUS: Record<MsgCardStep["status"], ToolStatus> = { running: "running", done: "success", error: "error" };
const MEDIA_WAIT = "正在取";
// 收起一行按种类数 (#773 #805); 子消息不再画头行 (#782)
const SUB_REPLY = "回复";
const TURN_INSERT = "补充";
const OPEN_LAST = 2;
const TURN_FOLD_CLOSE = "收起过程";
const TURN_EARLIER = "更早";
// 更早的只有一段时不收, 收成一行省不了地方
const FOLD_MIN = 2;
const SUB_LABEL: Record<Exclude<MsgCardPart["type"], "markdown">, string> = { steps: "操作", media: "附件", note: "提示" };
const MEDIA_GONE = "没取到";
// 相对时间 (刚刚, N 分钟前) 每 30 秒重算一次
const NOW_TICK_MS = 30_000;

const RECORD_OWNER = "接入人";
const RECORD_TURN = "这一回合";

/** 卡上的时间 (#712): 1 小时内相对 (刚刚, N 分钟前), 更久写 HH:mm (同消息时间); 跨天写 月/日 HH:mm。 */
export function turnTime(at: number, now: number): string {
  const rel = turnAgo(at, now);
  if (rel) return rel;
  const d = new Date(at);
  const hm = d.toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === new Date(now).toDateString() ? hm : `${d.toLocaleDateString(LOCALE, { month: "numeric", day: "numeric" })} ${hm}`;
}

/** 每段左上角一行淡色时间: 第一次出现的时间, 原地改过 (换成文件, 组里接了新项) 且不在同一分钟再写 "更新 X" (协议 turnEdited)。 */
function PartTime({ t, now }: { t: MsgCardTimes; now: number }) {
  if (!t.at) return null;
  const at = turnTime(t.at, now);
  const upd = turnEdited(t) && t.upd ? turnTime(t.upd, now) : at;
  return (
    <time dateTime={new Date(turnStamp(t) ?? t.at).toISOString()} className="text-[11px] leading-none text-sem-text-muted tabular-nums" data-slot="part-time">
      {at}
      {upd !== at ? ` · 更新 ${upd}` : ""}
    </time>
  );
}

/** 执行记录 (#712): 网关里这个对话的完整记录, 这一回合左侧色条标出; 能 @ 它的群成员与接入人可看 (服务端判, 切点 agent.turn.record)。 */
function TurnRecordView({ channel, seq, onClose }: { channel: string; seq: number; onClose: () => void }) {
  const [rec, setRec] = useState<TurnRecord | null>(null);
  const [err, setErr] = useState("");
  const now = useNow(NOW_TICK_MS);
  useEffect(() => {
    let on = true;
    api<TurnRecord>(PATH_CHAT_TURN_RECORD.replace("{channel}", encodeURIComponent(channel)).replace("{seq}", String(seq))).then(
      (r) => on && setRec(r),
      (e: Error) => on && setErr(e.message),
    );
    return () => void (on = false);
  }, [channel, seq]);
  return (
    <KitOverlay open onClose={onClose} kind="drawer" size="lg" title={TURN_RECORD_TITLE} description={rec ? `${rec.agent} 在网关里的对话${rec.owner ? `, ${rec.owner} 接入` : ""}` : undefined}>
      {err ? (
        <KitNotice tone="danger">{err}</KitNotice>
      ) : !rec ? (
        <KitLoading />
      ) : !rec.items.length ? (
        <KitNotice tone="primary">{rec.note ?? TURN_RECORD_NONE}</KitNotice>
      ) : (
        <ol className="flex min-w-0 flex-col gap-3" data-slot="turn-record">
          {rec.items.map((it) => (
            <li key={it.id} className={`flex min-w-0 flex-col gap-1.5 border-l-2 pl-3 ${it.mine ? "border-sem-info" : "border-transparent"}`}>
              <div className="flex items-center gap-2 text-xs text-sem-text-muted">
                <span className="font-medium text-sem-text">{it.role === "user" ? rec.owner || RECORD_OWNER : rec.agent}</span>
                {it.at > 0 && <span className="tabular-nums">{turnTime(it.at, now)}</span>}
                {it.mine && (
                  <Badge variant="outline" dot="info">
                    {RECORD_TURN}
                  </Badge>
                )}
              </div>
              {it.text.trim() && <MessageText text={it.text} />}
              {it.steps?.map((s, i) => <ToolCall key={i} className="w-fit max-w-full" call={{ id: `${it.id}-${i}`, name: s.name, status: STEP_STATUS[s.status], ...(s.summary ? { output: s.summary } : {}) }} />)}
              {it.live && (
                <KitGlow trigger="always" look="ink" className="w-fit text-xs">
                  {it.live}
                </KitGlow>
              )}
            </li>
          ))}
        </ol>
      )}
    </KitOverlay>
  );
}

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

/** 状态词前的点 (DSH StateDot): 进行中转圈, 出错红, 完成绿, 其余灰。 */
function stateDot(tone: KitTone, live: boolean): StateDotState {
  if (live) return "ongoing";
  return tone === "danger" ? "error" : tone === "warning" ? "warning" : tone === "success" ? "done" : "idle";
}

/** Multica 排法收起的过程一行 (对照 Multica Agent 消息的 "▸ N steps · 最近一步"): 回复 N 段 · 操作 N 步 · 附件 · 提示。 */
export function turnFoldSummary(parts: readonly MsgCardPart[]): string {
  const replies = parts.filter((p) => p.type === "markdown").length;
  return foldLine(replies ? `${SUB_REPLY} ${replies} 段` : "", parts);
}

/** QQ 排法更早的段合成一行 (#782, 同 Slack "N 条回复"): 更早 N 段 · 操作 N 步 · 附件 · 提示; 安卓 MsgCardView 同写法。 */
export function turnEarlier(parts: readonly MsgCardPart[]): string {
  return foldLine(`${TURN_EARLIER} ${parts.length} 段`, parts);
}

function foldLine(head: string, parts: readonly MsgCardPart[]): string {
  const steps = parts.reduce((n, p) => n + (p.type === "steps" ? p.steps.length : 0), 0);
  const out = [head, steps && `${SUB_LABEL.steps} ${steps} 步`, parts.some((p) => p.type === "media") && SUB_LABEL.media, parts.some((p) => p.type === "note") && SUB_LABEL.note];
  return out.filter(Boolean).join(" · ");
}

// 主人在回合中途的补充 (#805): 气泡外一行通知 (#782), 写谁补充了什么, 一直展开
function TurnInsert({ p, now }: { p: Extract<MsgCardPart, { type: "note" }>; now: number }) {
  return (
    <li className="flex w-full min-w-0 flex-col gap-1" data-slot="turn-insert">
      <span className="flex items-center gap-2 px-1 text-[11px] leading-none text-sem-info">
        <span className="font-medium">{`${p.by || "有人"} ${TURN_INSERT}`}</span>
        <PartTime t={p} now={now} />
      </span>
      <p className="rounded-lg bg-sem-info/10 px-3 py-2 text-sm break-words text-sem-text">{p.text}</p>
    </li>
  );
}

// 提示 (#782): 气泡外一行通知, 图标 + 语义色字, 时间在行尾; 不画框与底色, 同安卓 TurnNote
function TurnNote({ p, now }: { p: Extract<MsgCardPart, { type: "note" }>; now: number }) {
  const danger = p.tone === "danger";
  const Glyph = danger ? TriangleAlert : Bell;
  return (
    <li className="flex max-w-full min-w-0 items-center gap-1.5 px-1 text-xs" data-slot="turn-note" data-tone={p.tone ?? "info"}>
      <Glyph aria-hidden className={`size-3.5 shrink-0 ${danger ? KIT_TEXT.danger : "text-sem-text-muted"}`} />
      <span className={`min-w-0 break-words ${danger ? KIT_TEXT.danger : "text-sem-text-muted"}`}>{p.text}</span>
      <span className="shrink-0">
        <PartTime t={p} now={now} />
      </span>
    </li>
  );
}

/** 一段就是一条子消息 (#773 #782): 正文, 操作, 图片照同一发送者连发的气泡画, 时间在气泡右下 (#712)。不画细线, 圆点与 "回复 n / 附件" 头行。 */
function TurnSub({ p, now }: { p: Exclude<MsgCardPart, { type: "note" }>; now: number }) {
  const media = p.type === "media";
  return (
    <li className={`aioa-msg-bubble relative flex w-fit max-w-full min-w-0 flex-col gap-1 text-sm leading-relaxed break-words ${media ? "p-1.5" : "px-3.5 py-2"}`} data-slot="turn-sub" data-kind={p.type}>
      <Part p={p} turn />
      <span className={`self-end ${media ? "px-1.5 pb-0.5" : ""}`}>
        <PartTime t={p} now={now} />
      </span>
    </li>
  );
}

/** 更早的段收起后的一行, 点了展开, 展开后同一行 "收起过程" (两种排法同一个箭头, 安卓同)。 */
function FoldRow({ open, label, onToggle }: { open: boolean; label: string; onToggle: () => void }) {
  return (
    <li className="flex min-w-0" data-slot="turn-fold">
      <Button variant="ghost" size="xs" className="max-w-full font-normal text-sem-text-muted" aria-expanded={open} onClick={onToggle}>
        <KitChevron open={open} />
        <span className="truncate">{open ? TURN_FOLD_CLOSE : label}</span>
      </Button>
    </li>
  );
}

/** 默认露出的第一段: 最后两段与最后一条补充起; 更早的至少两段才收成一行 (#805 #782)。 */
export function turnOpenFrom(parts: readonly MsgCardPart[]): number {
  const lastIns = parts.reduce((at, p, i) => (p.type === "note" && p.ins ? i : at), -1);
  const at = Math.min(Math.max(0, parts.length - OPEN_LAST), lastIns < 0 ? parts.length : lastIns);
  return at >= FOLD_MIN ? at : 0;
}

/**
 * 子消息串 (切点 ui.chat.turn.thread 的 core): 气泡间距 4px; 还在做时末尾多一个气泡, 转圈 + 流光字写上游此刻在做什么, 右侧它变的时间。数据仍是 MsgCard.parts, 不改形状。
 * fold: Multica 排法把最后一段之前的过程收成一行 turnFoldSummary; QQ 排法把更早的段收成一行 turnEarlier, 点开全是气泡
 */
function TurnThread({ parts, live, liveAt, now, fold }: { parts: MsgCardPart[]; live?: string; liveAt?: number; now: number; fold: boolean }) {
  const [open, setOpen] = useState(false);
  const cut = fold ? (parts.length > 1 ? parts.length - 1 : 0) : turnOpenFrom(parts);
  const hide = open ? 0 : cut;
  return (
    <ol className="flex min-w-0 flex-col items-start gap-1" data-slot="turn-thread" data-point={POINT_TURN_THREAD}>
      {cut > 0 && <FoldRow open={open} label={(fold ? turnFoldSummary : turnEarlier)(parts.slice(0, cut))} onToggle={() => setOpen(!open)} />}
      {parts.map((p, i) => (i < hide ? null : p.type === "note" ? p.ins ? <TurnInsert key={i} p={p} now={now} /> : <TurnNote key={i} p={p} now={now} /> : <TurnSub key={i} p={p} now={now} />))}
      {live && (
        <li className="aioa-msg-bubble flex w-fit max-w-full min-w-0 items-center gap-2 px-3.5 py-2 text-sm" data-slot="turn-live">
          <StateDot state="ongoing" size={14} className="shrink-0" />
          <KitGlow trigger="always" look="ink" className="min-w-0 truncate">
            {live}
          </KitGlow>
          {liveAt ? <span className="shrink-0 text-[11px] text-sem-text-muted tabular-nums">{turnTime(liveAt, now)}</span> : null}
        </li>
      )}
    </ol>
  );
}

/**
 * 回合卡 (#687 #782, 切点 ui.message.card): 顶上是引用 (回的哪条, 点了跳回; 没有引用时写这回合回的那句), 下一行 状态点 + 状态词 · 更新于 · 执行记录 (#712);
 * 下面每段一条子消息气泡, 小事实一行淡字收尾。时间与动态都是服务端盖的字段, 这里只读。
 */
function TurnCardView({ card, face, quote, channel }: { card: MsgCard; face: MsgCardFace; quote?: ReactNode; channel?: string }) {
  const now = useNow(NOW_TICK_MS);
  const [record, setRecord] = useState(false);
  const upd = face.upd ?? face.at;
  const live = !!face.live;
  const tone = face.state.tone as KitTone;
  const fold = useChatLook() !== "qq";
  // 任何排法都不画系列色侧条 (#797 #808, 主人: 侧边黄/绿色条不要)
  return (
    <div className="flex w-[34rem] max-w-full min-w-0 flex-col gap-1.5" data-slot="turn-card">
      <header className="flex min-w-0 flex-col gap-1.5" data-slot="turn-head">
        {quote ?? (
          <p className="aioa-msg-quote line-clamp-2 min-w-0 self-start" title={face.title}>
            {face.title}
          </p>
        )}
        <div className="flex min-w-0 items-center gap-1.5 px-0.5 text-xs text-sem-text-muted">
          <StateDot state={stateDot(tone, live)} size={live ? 14 : 10} className="shrink-0" />
          <span className={`shrink-0 font-medium ${KIT_TEXT[tone] || "text-sem-text"}`}>{face.state.label}</span>
          <span aria-hidden>·</span>
          <time dateTime={new Date(upd).toISOString()} className="truncate tabular-nums" data-slot="turn-updated">
            {TURN_UPDATED} {turnTime(upd, now)}
          </time>
          {channel && face.src && (
            <Button variant="ghost" size="xs" className="shrink-0 font-normal text-sem-text-muted" onClick={() => setRecord(true)}>
              <ScrollText />
              {TURN_RECORD_TITLE}
            </Button>
          )}
        </div>
      </header>
      <TurnThread parts={card.parts} live={face.live} liveAt={face.liveAt} now={now} fold={fold} />
      {!!face.facts.length && (
        <p className="mt-1 px-1 text-[11px] text-sem-text-muted tabular-nums" data-slot="turn-facts">
          {face.facts.map((f) => `${f.label} ${f.value}`).join(" · ")}
        </p>
      )}
      {record && channel && face.src && <TurnRecordView channel={channel} seq={face.src} onClose={() => setRecord(false)} />}
    </div>
  );
}

/** quote: 回合卡把引用块画在卡顶 (群聊 MessageItem 给, 不再画在卡外); channel 给了才有 执行记录 键。 */
export function MsgCardView({ card, quote, channel }: { card: MsgCard; quote?: ReactNode; channel?: string }) {
  if (card.face) return <TurnCardView card={card} face={card.face} quote={quote} channel={channel} />;
  if (!card.parts.length) return null;
  return (
    <div className="mt-1.5 flex min-w-0 flex-col gap-2">
      {card.parts.map((p, i) => (
        <Part key={i} p={p} turn={false} />
      ))}
    </div>
  );
}
