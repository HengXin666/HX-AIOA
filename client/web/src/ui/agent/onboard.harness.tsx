import { PATH_CHAT_AGENTS, PATH_CTX_GRANTS, agentSetupLine, agentSetupUrl, type AgentJoinedFrame, type CloudMode, type CtxGrantIssued, type OnboardResult } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { link } from "../../core/link";
import { MOCK_USERS } from "../../core/projects-mock";
import { AgentConnect, type ConnectStart } from "../chat/connect/AgentConnect";
import { mockApi, mockSignIn } from "../dev/harness";

// ?mock=onboard: 群成员 + 里接入 Agent 的窗口 (#534); 不带参数是第一步; &family=cloud|local 直接到第二步, &mode=poll 定时巡群, &task=... 预填任务 (还要点 生成一句话); &joined=1 复制后 1 秒假装接入
const CHANNEL = "c_demo";
const REF = "ctx_demo";
const BASE = "https://aioa.example";
const q = new URLSearchParams(location.search);
const line = (secret: string) => agentSetupLine(agentSetupUrl(BASE, secret));

mockApi(MOCK_USERS[0]!, (path, init) => {
  if (init?.method !== "POST") return undefined;
  if (path === PATH_CTX_GRANTS) return { grant: { id: REF, name: "云 Agent", uid: "u", kind: "cloud-user", scope: { kind: "room", channel: CHANNEL }, perms: ["read", "listen", "send"], triggers: ["mention"], prefix: "hxc_demo", created: 0, expires: 0 }, token: "hxc_demo", prompt: line("hxc_demo") } satisfies CtxGrantIssued;
  if (path === PATH_CHAT_AGENTS.replace("{channel}", CHANNEL)) return { agent: { keyId: REF, sourceId: "s_demo", name: "云 Agent", reads: [CHANNEL], created: 0 }, prompt: line("hxk_demo"), key: "hxk_demo" } satisfies OnboardResult;
  return undefined;
});

export default function OnboardHarness() {
  const [ready, setReady] = useState(false);
  useEffect(() => void mockSignIn().then(setReady), []);
  useEffect(() => {
    if (!q.has("joined")) return;
    const fire = () => setTimeout(() => link.frames.emit({ t: "agent_joined", channel: CHANNEL, ref: REF, name: "恒心的云 Agent" } satisfies AgentJoinedFrame as never), 1000);
    window.addEventListener("click", (e) => void ((e.target as HTMLElement).closest("[data-connect-line] button") && fire()));
  }, []);
  const family = q.get("family");
  const start: ConnectStart | undefined = family === "cloud" || family === "local" ? { family, mode: (q.get("mode") ?? "user") as CloudMode, task: q.get("task") ?? undefined } : undefined;
  return <div className="h-screen w-full bg-background">{ready && <AgentConnect channel={CHANNEL} start={start} onClose={() => undefined} canPoll />}</div>;
}
