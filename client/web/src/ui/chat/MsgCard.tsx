import type { MsgCard, MsgCardFace, MsgCardMedia, MsgCardPart, MsgCardStep } from "@hx-aioa/protocol";
import { ToolCall, type ToolStatus } from "@hx/ui/agent";
import { Button } from "@hx/ui/ui/button";
import { Spin } from "@hx/ui/ui/spin";
import { useState } from "react";
import { KitAgentCard, KitChevron, KitFold, KitGlow, KitNotice } from "../kit";
import { CloudMediaView } from "../cloudagent/Messages";
import { FileView } from "../MessageParts";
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

/** 回合卡里的一个附件: 存成群文件的照群图片 / 文件画, 还在取的转圈占位, 取不到的只写名字。 */
function TurnMedia({ x }: { x: MsgCardMedia }) {
  if (x.file) return <FileView file={x.file} />;
  if (x.url) return <CloudMediaView x={x} />;
  const name = x.name || (x.kind === "image" ? "图片" : "文件");
  return (
    <div className="flex h-24 w-40 min-w-0 flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed border-sem-border px-3 text-xs text-sem-text-muted">
      {x.wait && <Spin />}
      <span className="max-w-full truncate" title={name}>
        {name}
      </span>
      <span>{x.wait ? MEDIA_WAIT : MEDIA_GONE}</span>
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
      return (
        <div className="flex min-w-0 flex-wrap items-start gap-2">
          {p.media.map((x, i) => (turn ? <TurnMedia key={x.id ?? i} x={x} /> : <CloudMediaView key={i} x={x} />))}
        </div>
      );
    case "note":
      return <KitNotice tone={p.tone === "danger" ? "danger" : "primary"}>{p.text}</KitNotice>;
  }
}

/** 回合卡 (#687, 切点 ui.message.card): 卡头是这回合回的那句与状态词, 正文按网关原始顺序, 进行中时底部一行流光说明, 小事实收尾。 */
function TurnCardView({ card, face }: { card: MsgCard; face: MsgCardFace }) {
  return (
    <div className="w-[34rem] max-w-full" data-slot="turn-card">
      <KitAgentCard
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

export function MsgCardView({ card }: { card: MsgCard }) {
  if (card.face) return <TurnCardView card={card} face={card.face} />;
  if (!card.parts.length) return null;
  return (
    <div className="mt-1.5 flex min-w-0 flex-col gap-2">
      {card.parts.map((p, i) => (
        <Part key={i} p={p} turn={false} />
      ))}
    </div>
  );
}
