import { FOLD_INTO_CARD_POINT, digest, discussLine, mdPlain, parseMsgCard, type AnswerDigest, type RunDiscussion } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { CornerUpLeft } from "lucide-react";
import { useState, type ReactNode } from "react";
import { currentUser } from "../../core/auth";
import { useChatLook } from "../../core/appearance";
import { textOf, type Message } from "../../core/chats";
import { shortTime } from "../ChatList";
import { KIT_BADGE, KitChevron } from "../kit";
import { runBlock } from "./run-block";
import { SenderAvatar } from "./SenderCard";
import { DISC_KEY } from "./BridgeConv";

// 讨论块 (切点 ui.chat.message.fold-into-card 的扩展, 协议 runStreams, 设计 v5 multi 规则 3): Agent 之间接力到 DISCUSS_MIN_HOP 的往来收成一块, 锚在首条的位置, 默认收起;
// 收起时露出人话, @我 的 Agent 消息与最后一条 (协议给的 shown), 其余连着的收成 "N 条 Agent 往来"; 每条紧凑一行, 点了就地展开成普通消息 (draw)
// QQ 排法: 头像位叠两个 Agent 头像, 名字行写 "Hark 与 Mmai · 讨论", 内容在浅底细边胶囊里; 时间线排法: 名字位直接是标题, 下面缩进的小线程
export const DISCUSS_POINT = FOLD_INTO_CARD_POINT;
const TXT_TAG = "讨论";
const TXT_HIDDEN = (n: number) => `${n} 条 Agent 往来`;
const TXT_ALL = (n: number) => `展开全部 ${n} 条`;
const TXT_LESS = "收起";
const TXT_AT_ME = "@你";
const TXT_LAST = "最新";
const TXT_STEPS = (n: number) => `${n} 步`;
const AV_SMALL = 20;

type Props = { d: RunDiscussion; bySeq: ReadonlyMap<number, Message>; open: ReadonlySet<string>; onToggle: (key: string) => void; draw: (seq: number) => ReactNode; mine: (m: Message) => boolean };

/** 一段话的紧凑写法: 长的或分了行的 (标题, 条目) 取摘要标题与关键行, 一句话的去掉 Markdown 全露。 */
const brief = (text: string, d: AnswerDigest): { head: string; lines: string[] } => (d.long || text.trim().includes("\n") ? { head: d.title, lines: d.lines.map((l) => l.text) } : { head: mdPlain(text), lines: [] });

/** 一条消息在块里的紧凑内容: 回合卡取答案 (还没答案写此刻在做什么), 人话与普通 Agent 消息取正文。 */
function compact(m: Message, me?: string): { head: string; lines: string[]; steps: number } {
  const raw = m.kind === "event" ? m.data.card : undefined;
  const card = raw ? parseMsgCard(raw) : null;
  if (card && typeof card === "object" && card.face) {
    const b = runBlock(card, me ? { me } : {});
    return { ...(b.answer ? brief(b.answer.text, b.answer.digest) : { head: b.view.live || b.view.status, lines: [] }), steps: b.view.nStep };
  }
  const text = textOf(m);
  return { ...brief(text, digest(text, me ? { me } : {})), steps: 0 };
}

function Row({ m, d, bySeq, mine, draw }: { m: Message; d: RunDiscussion; bySeq: Props["bySeq"]; mine: boolean; draw: Props["draw"] }) {
  const [full, setFull] = useState(false);
  const user = currentUser();
  const me = user?.display || user?.name;
  if (full) return <>{draw(m.seq)}</>;
  const c = compact(m, me);
  const to = m.reply ? bySeq.get(m.reply.seq) : undefined;
  const atMe = d.atMe.includes(m.seq);
  return (
    <div id={`m-${m.seq}`} className={`flex min-w-0 gap-2 rounded-md px-1.5 py-1 ${atMe ? "border-l-2 border-warning bg-warning/10" : ""}`} data-slot="disc-row" data-at-me={atMe || undefined}>
      <span className="shrink-0 pt-0.5">
        <SenderAvatar m={m} mine={mine} name={m.source.name} size={AV_SMALL} />
      </span>
      <Button variant="ghost" size="xs" className="h-auto min-w-0 flex-1 flex-col items-start gap-0.5 px-0 py-0 text-left font-normal whitespace-normal hover:bg-transparent" onClick={() => setFull(true)}>
        <span className="flex min-w-0 max-w-full flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">{m.source.name}</span>
          {to && (
            <span className="flex items-center gap-0.5">
              <CornerUpLeft className="size-3" />
              {to.source.name}
            </span>
          )}
          <span className="tabular-nums">{shortTime(m.ts)}</span>
          {atMe && <Badge variant="outline" dot={KIT_BADGE.warning}>{TXT_AT_ME}</Badge>}
          {m.seq === d.last && <Badge variant="secondary">{TXT_LAST}</Badge>}
          {c.steps > 0 && <span>{TXT_STEPS(c.steps)}</span>}
        </span>
        <span className="line-clamp-2 min-w-0 max-w-full text-sm leading-relaxed break-words text-foreground">{c.head}</span>
        {c.lines.map((l, i) => (
          <span key={i} className="line-clamp-1 min-w-0 max-w-full text-sm break-words text-muted-foreground">
            · {l}
          </span>
        ))}
      </Button>
    </div>
  );
}

export type DiscussItem = { kind: "row"; seq: number } | { kind: "hidden"; seqs: number[] };
/** 块里按时间画什么: 展开全是一条条; 收起时协议给的 shown 露出, 其余连着的收成一行 "N 条 Agent 往来"。 */
export function discussLayout(d: Pick<RunDiscussion, "seqs" | "shown">, opened: boolean): DiscussItem[] {
  const out: DiscussItem[] = [];
  for (const seq of d.seqs) {
    const last = out.at(-1);
    if (opened || d.shown.includes(seq)) out.push({ kind: "row", seq });
    else if (last?.kind === "hidden") last.seqs.push(seq);
    else out.push({ kind: "hidden", seqs: [seq] });
  }
  return out;
}

/** 讨论块: open 是 useBridge 的本机开合 (键 disc<锚>), 跳到收着的那条时 useBridge 先展开。 */
export function DiscussBlock({ d, bySeq, open, onToggle, draw, mine }: Props) {
  const flat = useChatLook() !== "qq";
  const key = DISC_KEY(d.seqs[0]!);
  const opened = open.has(key);
  const msgs = d.seqs.flatMap((s) => bySeq.get(s) ?? []);
  const first = (id: string) => msgs.find((m) => m.source.id === id);
  const nameOf = (id: string) => first(id)?.source.name ?? id;
  const title = discussLine(d, nameOf);
  const faces = d.agents.slice(0, 2).map(first).filter((m): m is Message => !!m);
  const body = discussLayout(d, opened).map((x) =>
    x.kind === "hidden" ? (
      <Button key={`h${x.seqs[0]}`} variant="ghost" size="xs" className="-ml-1 h-6 justify-start font-normal text-muted-foreground" onClick={() => onToggle(key)} data-slot="disc-hidden">
        ⋯ {TXT_HIDDEN(x.seqs.length)}
      </Button>
    ) : (
      bySeq.get(x.seq) && <Row key={x.seq} m={bySeq.get(x.seq)!} d={d} bySeq={bySeq} mine={mine(bySeq.get(x.seq)!)} draw={draw} />
    ),
  );
  const head = (
    <span className="flex min-w-0 flex-wrap items-center gap-1.5">
      <span className={flat ? "text-sm font-medium text-foreground" : "font-medium text-foreground"}>{title}</span>
      {d.atMe.length > 0 && <Badge variant="outline" dot={KIT_BADGE.warning}>{`${TXT_AT_ME} ${d.atMe.length}`}</Badge>}
      {d.live && <Badge variant="outline" dot={KIT_BADGE.primary} live />}
    </span>
  );
  const foot = (
    <Button variant="ghost" size="xs" className="-ml-1 h-6 justify-start font-normal text-muted-foreground" aria-expanded={opened} onClick={() => onToggle(key)} data-conv-toggle="" data-slot="disc-toggle">
      <KitChevron open={opened} />
      {opened ? TXT_LESS : TXT_ALL(d.seqs.length)}
    </Button>
  );
  const avatars = (
    <span className="flex flex-col items-center -space-y-1.5 pt-0.5" data-slot="disc-faces">
      {faces.map((m) => (
        <span key={m.seq} className="rounded-full ring-2 ring-background">
          <SenderAvatar m={m} mine={false} name={m.source.name} size={flat ? AV_SMALL : 24} />
        </span>
      ))}
    </span>
  );
  return (
    <div className={`aioa-msg flex min-w-0 gap-2.5 ${flat ? "-mx-2 mt-2 px-2 pt-1.5 pb-0.5" : "mt-3"}`} data-point={DISCUSS_POINT} data-slot="discuss" data-chat-look={flat ? "multica" : "qq"} data-open={opened || undefined}>
      <div className={`flex shrink-0 justify-center ${flat ? "w-7" : "w-9"}`}>{avatars}</div>
      {flat ? (
        <div className="flex min-w-0 flex-1 flex-col items-start">
          {/* 标题行只给最小高: 窄屏 @你 N 会折到第二行, 定高会叠到下面的 "N 条 Agent 往来" 上 */}
          <div className="flex min-h-7 min-w-0 items-center py-0.5 text-xs text-muted-foreground">{head}</div>
          <div className="flex w-full min-w-0 max-w-[600px] flex-col gap-0.5 border-l-2 border-border pl-3">
            {body}
            {foot}
          </div>
        </div>
      ) : (
        <div className="flex min-w-0 flex-1 flex-col items-start">
          <span className="aioa-msg-meta mb-1 flex items-center gap-1 px-0.5 text-xs text-muted-foreground">
            {faces.map((m) => m.source.name).join(" 与 ")} · {TXT_TAG} · {shortTime(d.start)}
          </span>
          <div className="flex w-full min-w-0 max-w-[92%] flex-col gap-1 rounded-2xl sm:max-w-[78%] border border-border bg-muted/40 px-3 py-2">
            <div className="text-sm">{head}</div>
            {body}
            {foot}
          </div>
        </div>
      )}
    </div>
  );
}
