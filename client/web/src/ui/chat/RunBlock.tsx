import { TURN_CONV_TITLE, digestFacts, turnRunView, turnTook, type MsgCard, type MsgCardFace, type TurnRunPlan, type TurnRunView } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { CheckCircle2, Circle, CircleDot, CornerDownRight, ExternalLink, ListChecks, Loader2, MessageSquare, XCircle } from "lucide-react";
import { useState, type ReactNode } from "react";
import { currentUser } from "../../core/auth";
import { useNow } from "../agent/gui/parts";
import { shortTime } from "../ChatList";
import { KIT_BADGE, KitChevron, KitGlow, KitNotice } from "../kit";
import { TurnConvChat } from "./MentionDelivery";
import { MessageText } from "./MessageText";
import { RUN_BLOCK_POINT, runBlock, type RunBlockAnswer, type RunItem } from "./run-block";
import { TurnInsert, TurnMediaPart } from "./turn-parts";

// 回合块 (切点 ui.chat.turn.run, 设计 v5 turn 方案 A + multi 规则 1/2): 顶替回合卡与卡尾; QQ 排法画在对方气泡里, 时间线排法接在名字行下, 同一份内容
// 只照 run-block.ts 的显示模型画: 状态在名字行 (RunStatus), 块里依次是 收起行 / 过程行, 清单, 正在…, 等批准, 答案 (长的只露摘要), 附件
const TXT_MORE = (n: number) => `前面 ${n} 条`;
const TXT_FOLD = "收起过程";
const TXT_SHOW = "查看过程";
const TXT_FULL = "展开全文";
const TXT_LESS = "收起";
const TXT_WRITING = "正在写回复";
const TXT_AT_ME = "@你";
const TXT_ADDED = "补充加的";
const TXT_REPLY = "回复";
const TXT_OPEN = "展开";
const TICK_GOING_MS = 1000;
const TICK_IDLE_MS = 60_000;
const MUTED = "text-sem-text-muted";

/** 名字行里的状态 (同一份 turnRunView): 排队中 / 工作中 · 1 分 5 秒 / 等你批准 / 已停下 · 安静 2 分钟 (落定原因, 同卡头 turnStateText) + 用时 4 分 45 秒 / 出错 / 掉线。 */
export function RunStatus({ card }: { card: MsgCard }) {
  const v = turnRunView(card);
  const going = card.state === "going";
  const now = useNow(going ? TICK_GOING_MS : TICK_IDLE_MS);
  const at = card.face?.at;
  const time = going ? (at !== undefined ? turnTook(now - at) : "") : v.took !== undefined ? `用时 ${turnTook(v.took)}` : "";
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5" data-slot="run-status" data-phase={v.phase}>
      <Badge variant="outline" dot={KIT_BADGE[v.tone]} live={going && v.phase !== "ask"} className="shrink-0">
        {v.status}
      </Badge>
      {/* 落定后的用时摘要行里也有, 窄屏名字行放不下时只在宽屏写 */}
      {time && <span className={`whitespace-nowrap tabular-nums ${going ? "" : "hidden sm:inline"}`}>{time}</span>}
    </span>
  );
}

const Time = ({ at }: { at: number }) =>
  at ? (
    <time dateTime={new Date(at).toISOString()} className={`ml-auto hidden shrink-0 pl-2 text-xs tabular-nums sm:inline ${MUTED}`}>
      {shortTime(at)}
    </time>
  ) : null;

function StepIcon({ status, sub }: { status: string; sub: boolean }) {
  if (status === "running") return <Loader2 aria-hidden className="size-3.5 shrink-0 animate-spin text-sem-info motion-reduce:animate-none" />;
  if (status === "error") return <XCircle aria-hidden className="size-3.5 shrink-0 text-sem-danger" />;
  if (sub) return <CornerDownRight aria-hidden className={`size-3.5 shrink-0 ${MUTED}`} />;
  return <CheckCircle2 aria-hidden className={`size-3.5 shrink-0 ${MUTED}`} />;
}

/** 一步: 动词 + 对象 (命令与路径等宽) + 尾巴; 有细节 (读了哪些文件, 进度) 时行尾小箭头点开。 */
function StepRow({ item }: { item: Extract<RunItem, { kind: "step" }> }) {
  const [open, setOpen] = useState(false);
  const l = item.line;
  return (
    <div className="min-w-0" data-slot="run-step" data-status={l.status}>
      <div className={`flex h-6 min-w-0 items-center gap-1.5 text-sm ${l.sub ? "pl-4" : ""}`}>
        <StepIcon status={l.status} sub={l.sub} />
        <span className={`shrink-0 ${MUTED}`}>{l.verb}</span>
        <span className={`min-w-0 truncate ${l.mono ? "font-mono text-xs" : ""}`}>{l.obj}</span>
        {l.tail && <span className="shrink-0 text-sem-danger">{l.tail}</span>}
        {l.detail.length > 0 && (
          <Button variant="ghost" size="icon-xs" className={`size-5 shrink-0 ${MUTED}`} aria-expanded={open} aria-label={open ? TXT_LESS : TXT_OPEN} onClick={() => setOpen(!open)} data-slot="run-step-open">
            <KitChevron open={open} />
          </Button>
        )}
        <Time at={item.at} />
      </div>
      {open && (
        <ul className={`ml-5 flex min-w-0 flex-col border-l border-sem-border pl-2 font-mono text-xs leading-5 ${MUTED}`} data-slot="run-step-detail">
          {l.detail.map((d, i) => (
            <li key={i} className="truncate">
              {d}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** 中间长回复: 只写摘要标题, 点了就地看全文。 */
function InterimRow({ item }: { item: Extract<RunItem, { kind: "interim" }> }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex min-w-0 flex-col" data-slot="run-interim">
      <div className="flex min-w-0 items-center gap-1.5 text-sm leading-6">
        <MessageSquare aria-hidden className={`size-3.5 shrink-0 ${MUTED}`} />
        <span className="min-w-0 truncate">{item.text}</span>
        <Button variant="ghost" size="xs" className={`h-5 px-1 ${MUTED}`} aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? TXT_LESS : TXT_OPEN}
        </Button>
        <Time at={item.at} />
      </div>
      {open && (
        <div className="ml-5 min-w-0 text-sm">
          <MessageText text={item.md} />
        </div>
      )}
    </div>
  );
}

/** whole: 画在一件事一张卡里, 中途说的话与中间长回复照全文画 (不截断)。 */
function RunRow({ item, whole }: { item: RunItem; whole: boolean }) {
  switch (item.kind) {
    case "step":
      return <StepRow item={item} />;
    case "interim":
      return whole ? <div className="min-w-0 text-sm" data-slot="run-interim"><MessageText text={item.md} /></div> : <InterimRow item={item} />;
    case "ins":
      return <div className="py-1"><TurnInsert p={item} /></div>;
    case "gap":
      return (
        <p className={`flex items-center gap-2 py-0.5 text-xs ${MUTED}`} data-slot="run-gap">
          <span className="h-px flex-1 bg-sem-border" />
          {item.text}
          <span className="h-px flex-1 bg-sem-border" />
        </p>
      );
    case "note":
      return item.tone === "danger" ? (
        <div className="py-1" data-slot="run-note" data-tone="danger">
          <KitNotice tone="danger">{item.text}</KitNotice>
        </div>
      ) : (
        <p className={`text-sm leading-6 ${MUTED}`} data-slot="run-note" data-tone="info">
          {item.text}
        </p>
      );
    default:
      return (
        <div className={`flex min-w-0 items-center gap-1.5 text-sm leading-6 ${MUTED}`} data-slot={`run-${item.kind}`}>
          {item.kind === "say" ? <MessageSquare aria-hidden className="size-3.5 shrink-0" /> : <CircleDot aria-hidden className="size-3.5 shrink-0" />}
          <span className={`min-w-0 ${whole ? "whitespace-pre-wrap break-words" : "truncate"}`}>{item.text}</span>
          <Time at={item.at} />
        </div>
      );
  }
}

const PLAN_ICON = {
  done: <CheckCircle2 aria-hidden className="size-3.5 shrink-0 text-sem-success" />,
  now: <Loader2 aria-hidden className="size-3.5 shrink-0 animate-spin text-sem-info motion-reduce:animate-none" />,
  todo: <Circle aria-hidden className={`size-3.5 shrink-0 ${MUTED}`} />,
  err: <XCircle aria-hidden className="size-3.5 shrink-0 text-sem-danger" />,
};

/** 计划清单 "2/4 项完成": 来源是待办工具或子任务, 两样都没有不画 (协议 turnPlanOf)。 */
function RunPlan({ plan }: { plan: TurnRunPlan }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-md border border-sem-border px-2.5 py-1.5" data-slot="run-plan" data-src={plan.src}>
      <p className={`flex items-center gap-1.5 text-xs ${MUTED}`}>
        <ListChecks aria-hidden className="size-3.5" />
        {plan.label}
      </p>
      {plan.items.map((x, i) => (
        <p key={i} className={`flex min-w-0 items-center gap-1.5 text-sm leading-6 ${x.state === "done" ? MUTED : ""}`} data-plan-state={x.state}>
          {PLAN_ICON[x.state]}
          <span className={`min-w-0 truncate ${x.state === "done" ? "line-through" : ""}`}>{x.text}</span>
          {x.added && <Badge variant="secondary">{TXT_ADDED}</Badge>}
        </p>
      ))}
    </div>
  );
}

/** 答案: 短的全露; 长的只露确定性摘要 (标题 + 至多 3 行关键行) 与 "展开全文 · 约 450 字 · 代码 13 行"; 还在写的长回复只露最后几行。 */
function RunAnswer({ a, gap, whole }: { a: RunBlockAnswer; gap: boolean; whole: boolean }) {
  const [full, setFull] = useState(false);
  const d = whole ? { ...a.digest, long: false } : a.digest;
  const head = gap && a.gap ? <p className={`text-xs ${MUTED}`} data-slot="run-gap">{`${a.gap} · ${TXT_REPLY}`}</p> : null;
  if (a.streaming && d.long)
    return (
      <div className="flex min-w-0 flex-col gap-1" data-slot="run-writing">
        {head}
        <p className={`flex items-center gap-1.5 text-xs ${MUTED}`} aria-live="polite">
          <Loader2 aria-hidden className="size-3.5 shrink-0 animate-spin text-sem-info motion-reduce:animate-none" />
          {`${TXT_WRITING} · 约 ${d.approx} 字`}
        </p>
        <div className="flex max-h-16 min-w-0 flex-col justify-end overflow-hidden text-sm">
          <MessageText text={a.text} />
        </div>
      </div>
    );
  if (!d.long || full)
    return (
      <div className="flex min-w-0 flex-col items-start gap-1" data-slot="run-answer">
        {head}
        <div className="min-w-0 max-w-full break-words">
          <MessageText text={a.text} />
        </div>
        {d.long && (
          <Button variant="ghost" size="xs" className={`-ml-2 ${MUTED}`} aria-expanded onClick={() => setFull(false)}>
            <KitChevron open />
            {TXT_LESS}
          </Button>
        )}
      </div>
    );
  return (
    <div className="flex min-w-0 flex-col items-start gap-1" data-slot="run-digest">
      {head}
      <p className="flex min-w-0 max-w-full items-center gap-1.5 font-medium">
        <span className="min-w-0 break-words">{d.title}</span>
        {d.askMe && <Badge variant="outline" dot={KIT_BADGE.warning}>{TXT_AT_ME}</Badge>}
      </p>
      <ul className="flex min-w-0 max-w-full flex-col gap-0.5 text-sm">
        {d.lines.map((l, i) => (
          <li key={i} className={`flex min-w-0 gap-1.5 ${l.kind === "key" ? "" : MUTED}`} data-line-kind={l.kind}>
            <span aria-hidden>·</span>
            <span className="min-w-0 break-words">{l.text}</span>
          </li>
        ))}
      </ul>
      <Button variant="ghost" size="xs" className={`-ml-2 max-w-full ${MUTED}`} aria-expanded={false} onClick={() => setFull(true)} data-slot="run-full">
        <KitChevron open={false} />
        <span className="truncate">{`${TXT_FULL} · ${digestFacts(d)}`}</span>
      </Button>
    </div>
  );
}

function Toggle({ open, label, slot, onClick }: { open: boolean; label: string; slot: string; onClick: () => void }) {
  return (
    <Button variant="ghost" size="xs" className={`-ml-2 h-auto min-h-6 max-w-full justify-start py-0.5 font-normal whitespace-normal ${MUTED}`} aria-expanded={open} onClick={onClick} data-slot={slot}>
      <KitChevron open={open} />
      <span className="min-w-0 text-left">{label}</span>
    </Button>
  );
}

function toggleOf(v: TurnRunView, all: boolean, hidden: number, summary: string): { open: boolean; label: string; slot: string } | null {
  if (v.collapsed) return { open: all, label: summary || TXT_SHOW, slot: "run-summary" };
  if (all && v.phase !== "error") return { open: true, label: TXT_FOLD, slot: "run-more" };
  return hidden ? { open: false, label: TXT_MORE(hidden), slot: "run-more" } : null;
}

/**
 * 回合块本体 (MsgCard 的带 face 分支): notes 是并进来的通知小字 (#1835), channel 与 face.conv 都有才给 看对话 (#2154)。
 * embed: 画在 一件事一张卡 (#2340) 的对话里: 答案全文不折 (那里聊天内容不截断是主人定的), 补充由卡的对话自己画, 看完整对话在卡尾 (等批准那块仍带 看对话)。
 */
export function RunBlockView({ card, face, notes, channel, seq, embed }: { card: MsgCard; face: MsgCardFace; notes?: ReactNode; channel?: string; seq?: number; embed?: boolean }) {
  const [all, setAll] = useState(false);
  const [conv, setConv] = useState(false);
  const user = currentUser();
  const me = user?.display || user?.name;
  const b = runBlock(card, { all, ...(me ? { me } : {}), ...(embed ? { talk: true } : {}) });
  const v = b.view;
  const t = toggleOf(v, all, b.hidden, b.summary);
  const convBtn = channel && face.conv && (
    <Button variant="ghost" size="xs" className={`h-6 px-1.5 font-normal ${MUTED}`} onClick={() => setConv(true)} data-turn-conv="">
      {TURN_CONV_TITLE}
      <ExternalLink aria-hidden />
    </Button>
  );
  return (
    <div className="flex min-w-0 max-w-full flex-col gap-1.5" data-slot="run-block" data-point={RUN_BLOCK_POINT} data-phase={v.phase}>
      {t && <Toggle {...t} onClick={() => setAll(!all)} />}
      {b.shown.some((x) => !embed || x.kind !== "ins") && (
        <div className="flex min-w-0 flex-col" data-slot="run-lines">
          {b.shown.map((x, i) => (embed && x.kind === "ins" ? null : <RunRow key={`${x.kind}${i}`} item={x} whole={!!embed} />))}
        </div>
      )}
      {!b.collapsed && notes}
      {v.plan && !b.collapsed && <RunPlan plan={v.plan} />}
      {v.live && !(b.answer?.streaming && b.answer.digest.long) && (
        <div className="flex min-w-0 items-center gap-1.5 text-sm" data-slot="run-live" aria-live="polite">
          <Loader2 aria-hidden className="size-3.5 shrink-0 animate-spin text-sem-info motion-reduce:animate-none" />
          <KitGlow trigger="always" look="ink" className="min-w-0 truncate">
            {v.live}
          </KitGlow>
        </div>
      )}
      {v.ask && (
        <div data-slot="run-ask">
          <KitNotice tone="warning" title={v.ask.text} action={convBtn || undefined}>
            {v.ask.title}
            {v.ask.why && <span className={`block text-xs ${MUTED}`}>{v.ask.why}</span>}
          </KitNotice>
        </div>
      )}
      {b.answer && <RunAnswer a={b.answer} gap={!b.collapsed} whole={!!embed} />}
      {b.media.length > 0 && <div className="min-w-0" data-slot="run-media"><TurnMediaPart media={b.media} /></div>}
      {b.tail.length > 0 && <p className={`text-xs ${MUTED}`} data-slot="run-tail">{b.tail.join(" ")}</p>}
      {!v.ask && !embed && convBtn && <div className="flex justify-end">{convBtn}</div>}
      {conv && channel && face.conv && <TurnConvChat channel={channel} conv={face.conv} at={seq} turnAt={face.at} onClose={() => setConv(false)} />}
    </div>
  );
}
