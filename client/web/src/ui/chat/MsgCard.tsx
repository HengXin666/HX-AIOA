import { POINT_TURN_THREAD, TURN_CONV_TITLE, TURN_TAIL_POINT, turnAgo, msgCardSegs, type MsgCardTail, type MsgCard, type MsgCardFace, type MsgCardMedia, type MsgCardPart, type MsgCardSeg, type MsgCardStep } from "@hx-aioa/protocol";
import { ToolCall, type ToolStatus } from "@hx/ui/agent";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { Spin } from "@hx/ui/ui/spin";
import { Download, ExternalLink, Loader2 } from "lucide-react";
import { useState } from "react";
import { LOCALE } from "../../core/constants";
import { openFile } from "../../core/files";
import { useNow } from "../agent/gui/parts";
import { KIT_ALBUM_MAX, KIT_BADGE, KitAvatar, KitAlbum, KitChevron, KitFold, KitImageViewer, KitNotice, kitToast, type KitAlbumTile } from "../kit";
import { useUser } from "../../app/hooks";
import { currentUser } from "../../core/auth";
import { PersonAvatar } from "../people/PersonAvatar";
import { CONV_AVATAR_PX } from "../chat-view";
import { shortTime } from "../ChatList";
import { ConvView, type ConvSeg } from "./ConvView";
import { CloudMediaView } from "../cloudagent/Messages";
import { FileView, useMediaSrcs } from "../MessageParts";
import { MessageText } from "./MessageText";
import { TurnConvChat } from "./MentionDelivery";

// 聚合卡片 (#685, 切点 ui.message.card): 一轮回复按顺序画: 正文, 折叠的操作, 图片与文件, 提示; 与安卓 chat/MsgCardView.kt 同排法
// 带 face 的是回合卡 (#687): 整块画成 Agent 卡 (色条, 卡头状态, 常驻正文, 进行中一行, 小事实); 排序, 折叠, 状态与小事实都由服务端算好, 这里只读字段
const STEP_STATUS: Record<MsgCardStep["status"], ToolStatus> = { running: "running", done: "success", error: "error" };
const MEDIA_WAIT = "正在取";
// 子消息头行 (#773): 正文按第几条数, 其余写种类
const SUB_REPLY = "回复";
const TURN_INSERT = "补充";
const TURN_INSERT_WHO = "有人";
const SUB_LABEL: Record<Exclude<MsgCardPart["type"], "markdown">, string> = { steps: "操作", media: "附件", note: "提示" };
const MEDIA_GONE = "没取到";
// 相对时间 (刚刚, N 分钟前) 每 30 秒重算一次
const NOW_TICK_MS = 30_000;


/** 卡上的时间 (#712): 1 小时内相对 (刚刚, N 分钟前), 更久写 HH:mm (同消息时间); 跨天写 月/日 HH:mm。 */
export function turnTime(at: number, now: number): string {
  const rel = turnAgo(at, now);
  if (rel) return rel;
  const d = new Date(at);
  const hm = d.toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === new Date(now).toDateString() ? hm : `${d.toLocaleDateString(LOCALE, { month: "numeric", day: "numeric" })} ${hm}`;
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

const Parts = ({ parts }: { parts: MsgCardPart[] }) => (
  <div className="flex min-w-0 flex-col gap-2">
    {parts.map((p, i) => (
      <Part key={i} p={p} turn={false} />
    ))}
  </div>
);

// 卡片分段 (#861): 我那段画我的头像, Agent 每段画它的品牌头像
function useSegs(segs: MsgCardSeg[]): ConvSeg[] {
  const me = useUser();
  return segs.map((g) => {
    const name = g.who?.name ?? (g.role === "user" ? "我" : "Agent");
    const avatar = g.role === "user" && me ? <PersonAvatar uid={me.id} name={name} size={CONV_AVATAR_PX} /> : <KitAvatar face={{ kind: "agent", brand: name }} name={name} size={CONV_AVATAR_PX} />;
    return { key: g.id, name, avatar, mine: g.role === "user", ...(g.at ? { time: shortTime(g.at) } : {}), body: <Parts parts={g.parts} /> };
  });
}

function SegCard({ segs }: { segs: MsgCardSeg[] }) {
  return (
    <div className="mt-1.5 min-w-0">
      <ConvView segs={useSegs(segs)} />
    </div>
  );
}

/**
 * 回合卡 (#687, 切点 ui.message.card): 卡顶是引用 (回的哪条), 卡头首行是这回合回的那句 (至多两行), 次行状态词, 右侧 "更新于" (#712, 两端同位置), 正文按网关原始顺序 (每段左上淡色时间),
 * 进行中时底部一行流光写上游此刻在做什么 (右侧它变的时间), 小事实收尾。时间与动态都是服务端盖的字段, 这里只读。
 */
/**
 * 回合卡里的多轮回复画成子消息 (#773): 左侧一条细线串起这一回合的每一段, 每段一个圆点 + 头行 (第几条回复 / 操作 / 附件 / 提示, 出现与更新时间);
 * 还在做时末尾多一条 进行中 (强调色圆点, 它此刻在做什么, 原来卡底那一行)。数据仍是 MsgCard.parts, 不改形状。切点 ui.chat.turn.thread 的 core。
 */
/** Multica 排法收起的过程一行 (对照 Multica Agent 消息的 "▸ N steps · 最近一步"): 回复 N 段 · 操作 N 步 · 附件 · 提示。 */
export function turnFoldSummary(parts: readonly MsgCardPart[]): string {
  const replies = parts.filter((p) => p.type === "markdown").length;
  const steps = parts.reduce((n, p) => n + (p.type === "steps" ? p.steps.length : 0), 0);
  const out = [replies && `${SUB_REPLY} ${replies} 段`, steps && `${SUB_LABEL.steps} ${steps} 步`, parts.some((p) => p.type === "media") && SUB_LABEL.media, parts.some((p) => p.type === "note") && SUB_LABEL.note];
  return out.filter(Boolean).join(" · ");
}

// 主人在回合中途的补充 (#805 #827): 靠右画成和自己发言同色的气泡, 头行 "名字 补充"; 气泡旁画补充人头像 (#29821, 同群里自己发言), 旧卡没 uid 时按主人 (补充多是主人发的)
function TurnInsert({ p }: { p: Extract<MsgCardPart, { type: "note" }> }) {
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

// 这一回合按网关原始顺序 (#15364): 说的话直接是正文, 操作收成一行, 附件, 提示, 主人补充靠右; 服务端标的 fold (长正文) 不再折, 正常聊天不会把一句回复藏起来
function TurnPart({ p }: { p: MsgCardPart }) {
  if (p.type === "markdown") return <div data-slot="turn-say" className="min-w-0 max-w-full break-words"><MessageText text={p.text} /></div>;
  if (p.type === "note" && p.ins) return <TurnInsert p={p} />;
  return (
    <div className="min-w-0 max-w-full" data-slot="turn-part">
      <Part p={p} turn />
    </div>
  );
}

/** 卡尾小字 (#1835): 原来单发的通知 (已回复 / 出错 / 收到补充 / 回执) 一行一条, 前面是时间。 */
function TailNotes({ tail, now }: { tail: readonly MsgCardTail[]; now: number }) {
  return tail.map((t, i) => (
    <p key={i} className="flex min-w-0 gap-2" data-slot="turn-tail-note" data-tone={t.tone}>
      <time dateTime={new Date(t.at).toISOString()} className="shrink-0 tabular-nums">{turnTime(t.at, now)}</time>
      <span className="min-w-0 break-words">{t.text}</span>
    </p>
  ));
}

/**
 * 桥接回合 (#687, #15364 改): 群里 @ 桥接的 Agent 后它回的话和群里别的发言一样画进消息气泡 (QQ 排法是对方气泡, Multica 排法是正文, 由 MessageItem 的 ChatRow 给), 一眼看得见, 不收进卡;
 * 卡尾一块 (#1835, 切点 ui.chat.turn.tail): 首行 状态 · 此刻在做什么 · 时间, 下面是并进来的通知小字与小事实; 执行记录已去掉。时间与动态都是服务端盖的字段, 这里只读。
 */
function TurnCardView({ card, face, channel, seq }: { card: MsgCard; face: MsgCardFace; channel?: string; seq?: number }) {
  const now = useNow(NOW_TICK_MS);
  const [conv, setConv] = useState(false);
  const at = face.live ? (face.liveAt ?? face.upd ?? face.at) : (face.upd ?? face.at);
  return (
    <div className="flex min-w-0 max-w-full flex-col items-start gap-2" data-slot="turn-card" data-point={POINT_TURN_THREAD}>
      {card.parts.map((p, i) => (
        <TurnPart key={i} p={p} />
      ))}
      <div className="flex min-w-0 max-w-full flex-col gap-0.5 rounded-md border border-sem-border px-2.5 py-1.5 text-xs text-sem-text-muted" data-slot="turn-tail" data-point={TURN_TAIL_POINT}>
        <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5" data-slot="turn-meta">
          <Badge variant="outline" dot={KIT_BADGE[face.state.tone]} live={!!face.live} className="shrink-0">
            {face.state.label}
          </Badge>
          {face.live && (
            <span className="flex min-w-0 items-center gap-1" data-slot="turn-live">
              <Loader2 aria-hidden className="size-3 shrink-0 animate-spin text-sem-info motion-reduce:animate-none" data-turn-spin="" />
              <span className="min-w-0 truncate">{face.live}</span>
            </span>
          )}
          <time dateTime={new Date(at).toISOString()} className="tabular-nums" data-slot="turn-updated">
            {turnTime(at, now)}
          </time>
          {channel && face.conv && (
            <Button variant="ghost" size="xs" className="ml-auto h-auto px-1 py-0 text-xs font-normal text-sem-text-muted" onClick={() => setConv(true)} data-turn-conv="">
              {TURN_CONV_TITLE}
              <ExternalLink aria-hidden />
            </Button>
          )}
        </p>
        {card.tail && <TailNotes tail={card.tail} now={now} />}
        {face.facts.length > 0 && (
          <p className="flex min-w-0 flex-wrap gap-x-2" data-slot="turn-facts">
            {face.facts.map((f) => (
              <span key={f.label} className="tabular-nums">
                {f.label} {f.value}
              </span>
            ))}
          </p>
        )}
      </div>
      {conv && channel && face.conv && <TurnConvChat channel={channel} conv={face.conv} at={seq} turnAt={face.at} onClose={() => setConv(false)} />}
    </div>
  );
}

/** 通知群的会话卡 (#1835): 一段段对话之后, 卡尾接并进来的通知小字。 */
function SegTail({ tail }: { tail: readonly MsgCardTail[] }) {
  const now = useNow(NOW_TICK_MS);
  return (
    <div className="mt-1.5 flex min-w-0 flex-col gap-0.5 rounded-md border border-sem-border px-2.5 py-1.5 text-xs text-sem-text-muted" data-slot="turn-tail" data-point={TURN_TAIL_POINT}>
      <TailNotes tail={tail} now={now} />
    </div>
  );
}

/** 桥接回合的引用块由消息行画在气泡里 (#15364); 卡尾小字见 TurnCardView / SegTail (#1835); channel 给了才有 看对话 (seq 是卡这条, 给 在群里查看)。 */
export function MsgCardView({ card, channel, seq }: { card: MsgCard; channel?: string; seq?: number }) {
  if (card.face) return <TurnCardView card={card} face={card.face} {...(channel ? { channel } : {})} {...(seq !== undefined ? { seq } : {})} />;
  const segs = msgCardSegs(card);
  if (segs)
    return (
      <>
        <SegCard segs={segs} />
        {card.tail && <SegTail tail={card.tail} />}
      </>
    );
  if (!card.parts.length) return null;
  return (
    <div className="mt-1.5 flex min-w-0 flex-col gap-2">
      {card.parts.map((p, i) => (
        <Part key={i} p={p} turn={false} />
      ))}
    </div>
  );
}

