import { AGENT_LAYOUT_HINT, AGENT_LAYOUT_LABEL, AGENT_LAYOUTS, POINT_TURN_LAYOUT, type AgentLayout, type MsgCard } from "@hx-aioa/protocol";
import { useMemo } from "react";
import { AgentFaceView } from "../chat/AgentFace";
import { MsgCardView, TurnMovedRow } from "../chat/MsgCard";
import { ChatAgentRail } from "../chat-view";

// 设置里两种版式的预览 (#1859): 用群聊里同一套组件 (回合卡, 原位提示, 工作中胶囊) 画一小段假对话, 点哪块选哪种
const WHO = "Hark";
const PEER = ["我先插一句: 截图要深色的", "好, 晚点一起看"];
const MIN = 60_000;
const NOOP = () => {};

function sample(now: number): MsgCard {
  return {
    state: "going",
    parts: [
      { type: "markdown", text: "收到, 开始做。三家各配一张图, 再写结论。", at: now - 9 * MIN },
      { type: "markdown", text: "收到你的补充, 正在画 Unraid 首页图。", at: now - 2 * MIN },
    ],
    face: { title: "调研三家 NAS 的首页布局", state: { label: "工作中", tone: "primary" }, series: 0, at: now - 9 * MIN, upd: now - 2 * MIN, live: "正在执行 generate_image", liveAt: now - 20_000, facts: [] },
  };
}

const Peer = ({ text }: { text: string }) => (
  <p className="aioa-msg-bubble w-fit max-w-[85%] px-3.5 py-2 text-sm">{text}</p>
);
// 回合在群里画在对方气泡里 (#15364), 预览同样套一层
const Turn = ({ card }: { card: MsgCard }) => (
  <div className="aioa-msg-bubble w-fit max-w-[92%] px-3.5 py-2 text-sm">
    <MsgCardView card={card} />
  </div>
);

function Preview({ layout, card }: { layout: AgentLayout; card: MsgCard }) {
  const rail = [{ id: WHO, name: WHO, text: "", running: true, face: <AgentFaceView face={undefined} name={WHO} size="sm" seed={WHO} />, onLocate: NOOP }];
  return (
    <div className="pointer-events-none flex flex-col gap-2 [zoom:0.72]" aria-hidden>
      {layout === "top" ? (
        <>
          <TurnMovedRow who={WHO} onClick={NOOP} />
          <Peer text={PEER[0]!} />
          <Turn card={card} />
        </>
      ) : (
        <>
          <Turn card={card} />
          {PEER.map((t) => (
            <Peer key={t} text={t} />
          ))}
        </>
      )}
      <ChatAgentRail items={rail} />
    </div>
  );
}

/** 外观 → 云 Agent 消息: 两块预览即选项, 选中的描边; 两端同名偏好 agentLayout (协议 AGENT_LAYOUTS)。 */
export function AgentLayoutPick({ value, onChange }: { value: AgentLayout; onChange: (v: AgentLayout) => void }) {
  const card = useMemo(() => sample(Date.now()), []);
  return (
    <div role="radiogroup" className="grid grid-cols-2 gap-3" data-slot="agent-layout-pick" data-point={POINT_TURN_LAYOUT}>
      {AGENT_LAYOUTS.map((k) => (
        <button
          key={k}
          type="button"
          role="radio"
          aria-checked={value === k}
          onClick={() => onChange(k)}
          className={`flex min-w-0 flex-col gap-2 overflow-hidden rounded-lg border p-3 text-left transition-colors ${value === k ? "border-primary ring-1 ring-primary" : "border-sem-border hover:bg-sem-muted"}`}
          data-layout={k}
        >
          <span className="text-sm font-medium">{AGENT_LAYOUT_LABEL[k]}</span>
          <span className="text-xs text-sem-text-muted">{AGENT_LAYOUT_HINT[k]}</span>
          <div className="h-64 overflow-hidden rounded-md bg-background p-2">
            <Preview layout={k} card={card} />
          </div>
        </button>
      ))}
    </div>
  );
}
