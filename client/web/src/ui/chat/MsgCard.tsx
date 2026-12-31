import { TURN_TAIL_POINT, turnAgo, msgCardSegs, type MsgCardTail, type MsgCard, type MsgCardPart, type MsgCardSeg, type MsgCardStep } from "@hx-aioa/protocol";
import { ToolCall, type ToolStatus } from "@hx/ui/agent";
import { Button } from "@hx/ui/ui/button";
import { useState } from "react";
import { LOCALE } from "../../core/constants";
import { useNow } from "../agent/gui/parts";
import { KitAvatar, KitChevron, KitFold, KitNotice } from "../kit";
import { useUser } from "../../app/hooks";
import { PersonAvatar } from "../people/PersonAvatar";
import { CONV_AVATAR_PX } from "../chat-view";
import { shortTime } from "../ChatList";
import { ConvView, type ConvSeg } from "./ConvView";
import { CloudMediaView } from "../cloudagent/Messages";
import { MessageText } from "./MessageText";
import { RunBlockView } from "./RunBlock";

// 聚合卡片 (#685, 切点 ui.message.card): 一轮回复按顺序画: 正文, 折叠的操作, 图片与文件, 提示; 与安卓 chat/MsgCardView.kt 同排法
// 带 face 的是回合卡 (#687): 画成回合块 (RunBlock.tsx, v5 设计 A + C: 状态, 正在…, 最近几步, 清单, 答案摘要), 两种聊天排法共用
const STEP_STATUS: Record<MsgCardStep["status"], ToolStatus> = { running: "running", done: "success", error: "error" };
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

function Part({ p }: { p: MsgCardPart }) {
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
      return (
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
      <Part key={i} p={p} />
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

/** 卡尾小字 (#1835): 原来单发的通知 (已回复 / 出错 / 收到补充 / 回执) 一行一条, 前面是时间。 */
function TailNotes({ tail, now }: { tail: readonly MsgCardTail[]; now: number }) {
  return tail.map((t, i) => (
    <p key={i} className="flex min-w-0 gap-2" data-slot="turn-tail-note" data-tone={t.tone}>
      <time dateTime={new Date(t.at).toISOString()} className="shrink-0 tabular-nums">{turnTime(t.at, now)}</time>
      <span className="min-w-0 break-words">{t.text}</span>
    </p>
  ));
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

/** 回合块里并进来的通知 (#1835 已回复 / 出错 / 收到补充): 过程末尾几行小字, 不再套框。 */
function RunNotes({ tail }: { tail: readonly MsgCardTail[] }) {
  const now = useNow(NOW_TICK_MS);
  return (
    <div className="flex min-w-0 flex-col gap-0.5 text-xs text-sem-text-muted" data-slot="run-notes" data-point={TURN_TAIL_POINT}>
      <TailNotes tail={tail} now={now} />
    </div>
  );
}

/** 桥接回合画成回合块 (卡顶那句由消息行画在气泡里, #28146); 卡尾通知小字见 SegTail (#1835); channel 给了才有 看对话 (seq 是卡这条, 给 在群里查看)。 */
export function MsgCardView({ card, channel, seq }: { card: MsgCard; channel?: string; seq?: number }) {
  if (card.face) return <RunBlockView card={card} face={card.face} notes={card.tail && <RunNotes tail={card.tail} />} {...(channel ? { channel } : {})} {...(seq !== undefined ? { seq } : {})} />;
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
        <Part key={i} p={p} />
      ))}
    </div>
  );
}

