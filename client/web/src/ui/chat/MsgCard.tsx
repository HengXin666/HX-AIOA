import { msgCardSegs, type MsgCard, type MsgCardPart, type MsgCardSeg, type MsgCardStep } from "@hx-aioa/protocol";
import { ToolCall, type ToolStatus } from "@hx/ui/agent";
import { KitAvatar, KitFold, KitNotice } from "../kit";
import { useUser } from "../../app/hooks";
import { PersonAvatar } from "../people/PersonAvatar";
import { CONV_AVATAR_PX } from "../chat-view";
import { shortTime } from "../ChatList";
import { ConvView, type ConvSeg } from "./ConvView";
import { CloudMediaView } from "../cloudagent/Messages";
import { MessageText } from "./MessageText";

// 聚合卡片 (#685, 切点 ui.message.card): 一轮回复按顺序画在气泡里: 正文, 折叠的操作, 图片与文件, 提示; 与安卓 chat/MsgCardView.kt 同排法
const STEP_STATUS: Record<MsgCardStep["status"], ToolStatus> = { running: "running", done: "success", error: "error" };

function stepSummary(steps: MsgCardStep[]): string | undefined {
  const running = steps.filter((s) => s.status === "running").length;
  const failed = steps.filter((s) => s.status === "error").length;
  return running ? `${running} 步进行中` : failed ? `${failed} 步出错` : undefined;
}

function Part({ p }: { p: MsgCardPart }) {
  switch (p.type) {
    case "markdown":
      return <MessageText text={p.text} />;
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

export function MsgCardView({ card }: { card: MsgCard }) {
  const segs = msgCardSegs(card);
  if (segs) return <SegCard segs={segs} />;
  if (!card.parts.length) return null;
  return (
    <div className="mt-1.5">
      <Parts parts={card.parts} />
    </div>
  );
}
