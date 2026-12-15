import { triggerView, type ChatAgent } from "@hx-aioa/protocol";
import { KIT_AVATAR_PX, KitRow, type KitTone } from "../kit";
import { AgentFace } from "./AgentFace";
import { agentStatus, rowParts, type AgentStatus } from "./agent-status";

const DOT_TONE: Record<AgentStatus["dot"], KitTone> = { success: "success", info: "primary", muted: "muted", warning: "warning", destructive: "danger" };
const HHMM: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit", hour12: false };

// 群资料里的一行定时巡群 Agent (对照安卓 PollAgentRows), 是一个 KitRow (#535): 头像, 名字, 次行种类与谁接入 (#591) 再接胶囊放不下的说明 (#600), 状态标签; issue 是要处理的问题, 放在次行第二行
export function AgentRow({ channel, a, kind, listening, issue, onOpen }: { channel: string; a: ChatAgent; kind: string; listening: boolean; issue?: { title: string; error: boolean }; onOpen?: () => void }) {
  const st = agentStatus(a, listening);
  // 定时的下一次与迟到 (对照安卓 AgentsSection 的卡片): 与设置页同一套推算
  const run = a.trigger ? triggerView(a.trigger, a.lastRun, Date.now()) : null;
  const next = run?.parsed && run.next ? `下次 ${new Date(run.next).toLocaleTimeString("zh-CN", HHMM)}` : "";
  const sub = (
    <>
      {kind}
      {run?.late ? <span className="text-sem-danger"> · 未按时运行</span> : null}
      {rowParts(st, next).map((p) => ` · ${p}`)}
      {issue && <span className={`block ${issue.error ? "text-sem-danger" : "text-sem-warning"}`}>{issue.title}</span>}
    </>
  );
  return (
    <KitRow
      size="sm"
      title={a.plugin ? `${a.name} · 插件` : a.name}
      media={<AgentFace channel={channel} sourceId={a.sourceId} name={a.name} size={KIT_AVATAR_PX.sm} />}
      sub={sub}
      badges={[{ text: st.label, tone: DOT_TONE[st.dot] }]}
      onOpen={onOpen}
    />
  );
}
