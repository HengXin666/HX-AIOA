import { AGENT_NAME_TAKEN, FAMILY_PRODUCTS, FEATURED_PRODUCTS, PATH_CHAT_AGENTS, PATH_CHAT_CTX, PATH_CHAT_WORKSPACE, PATH_CLOUD_AGENT_GATEWAYS, PATH_CLOUD_AGENT_QUOTA, PATH_CLOUD_AGENT_WORKSPACE, PATH_CTX_GRANTS, type ChatWorkspace, type AgentFeatured, type CtxChatBots, agentSetupLine, agentSetupUrl, type AgentJoinedFrame, type CloudMode, type CtxGrantIssued, type OnboardResult } from "@hx-aioa/protocol";
import { useEffect, useState } from "react";
import { link } from "../../core/link";
import { MOCK_USERS } from "../../core/projects-mock";
import { AgentConnect, type ConnectStart } from "../chat/connect/AgentConnect";
import { mockApi, mockSignIn } from "../dev/harness";

// ?mock=onboard: 接入 Agent 的窗口 (#534 #571 #586); 默认 云 Agent · 用户触发; &family=local 本地 Agent, &product=<产品> 预选 (本地按 CTX_PRODUCTS, 云按 CLOUD_PRODUCTS, 群里已有一个 Hark, 默认名是 Hark 2); &mode=poll 定时巡群, &task=... 预填每轮任务; 都要点 生成一句话; &joined=1 复制后 1 秒假装接入; 名称填 早报 时假服务端回 AGENT_NAME_TAKEN (别人刚接的, 本地还没拉到); &featured=mine 主人改过单独展示清单, &featured=wait 在读一直没回来 (#603); &workspace=online|offline 群有工作区映射 (#612 P8, 默认没有), &wsfail=502|409 接工作区时颁发失败 (409 之后重读映射回没有, 同映射刚被删); &accounts=100 造多账号列表 (最多 300), 用来看列表内滚动
const CHANNEL = "c_demo";
const REF = "ctx_demo";
const SERVER_TAKEN = "早报";
const BASE = "https://aioa.example";
const q = new URLSearchParams(location.search);
const line = (secret: string) => agentSetupLine(agentSetupUrl(BASE, secret));

const MINE: AgentFeatured = { local: ["gemini"], cloud: ["manus", "hark"] };
const BOTS: CtxChatBots = { bots: [{ id: "ctx:ctx_hk", name: "恒心的Hark", label: "Hark", kind: "cloud-user", product: "hark", issuer: { id: "u1", name: "恒心" }, canMention: true }], polls: [], featured: q.get("featured") === "mine" ? MINE : FEATURED_PRODUCTS };
const WS = q.get("workspace");
const WS_FAIL = Number(q.get("wsfail") ?? 0);
const NO_GW = q.get("nogw") === "1";
const GATEWAYS = NO_GW ? [] : [{ id: "gw_home", name: "家里", base: "https://hark.example", at: 0 }, { id: "gw_office", name: "公司", base: "https://office.example", at: 0 }];
const MANY = Math.max(0, Math.min(300, Number(q.get("accounts") ?? 0)));
const extraAccounts = Array.from({ length: MANY }, (_, i) => ({ id: `acc_${i}`, name: `账号 ${i + 1}`, handle: `user${i + 1}@example.com`, status: i % 3 === 0 ? "working" : "idle" }));
const WORKSPACE = { groups: [], accounts: [
  { id: "acc_hark", name: "Hark 账号", handle: "hark@example.com", status: "working" },
  ...extraAccounts,
], agents: [
  { id: "a_hark", name: "Hark", accountId: "acc_hark", status: "working" },
  { id: "a_grok", name: "Grok", status: "unread" },
  ...extraAccounts.map((a, i) => ({ id: `a_${i}`, name: a.name, accountId: a.id, status: a.status })),
] };
const WORKSPACE_OFFICE = { groups: [], accounts: [
  { id: "acc_muse", name: "Muse 账号", handle: "muse@example.com", status: "idle" },
], agents: [{ id: "a_muse", name: "Muse", accountId: "acc_muse" }] };
let wsGone = false;
const workspace = (online: boolean): ChatWorkspace => ({ mapping: { id: "m_demo", scope: { kind: "project", id: "j:dev" }, conn: "c_demo", ws: "w_demo", owner: "u1", created: 0 }, level: "project", status: { online, checkedAt: 0, agents: [] } });
mockApi(MOCK_USERS[0]!, (path, init) => {
  if (path === PATH_CLOUD_AGENT_GATEWAYS) return { gateways: GATEWAYS };
  if (path === PATH_CLOUD_AGENT_WORKSPACE.replace("{id}", "gw_home")) return WORKSPACE;
  if (path === PATH_CLOUD_AGENT_WORKSPACE.replace("{id}", "gw_office")) return WORKSPACE_OFFICE;
  if (path === PATH_CLOUD_AGENT_QUOTA.replace("{id}", "gw_home")) return { accounts: [{ accountId: "acc_hark", meters: [{ id: "daily", label: "今日额度", used: 20, limit: 100, unit: "token", percent: 20 }] }], totals: [] };
  if (path === PATH_CHAT_WORKSPACE.replace("{channel}", CHANNEL)) return !wsGone && (WS === "online" || WS === "offline") ? workspace(WS === "online") : { mapping: null };
  if (path === PATH_CHAT_CTX.replace("{channel}", CHANNEL)) return q.get("featured") === "wait" ? new Promise<never>(() => undefined) : BOTS;
  if (path === PATH_CTX_GRANTS && init?.method !== "POST") return { grants: [] };
  if (init?.method !== "POST") return undefined;
  if ((JSON.parse(String(init.body ?? "{}")) as { name?: string }).name === SERVER_TAKEN) return Response.json({ error: AGENT_NAME_TAKEN, code: "conflict" }, { status: 409 });
  if (path === PATH_CTX_GRANTS && WS_FAIL && (JSON.parse(String(init.body ?? "{}")) as { workspace?: boolean }).workspace) {
    wsGone = WS_FAIL === 409;
    return Response.json({ error: "hxoad 请求失败", code: "upstream" }, { status: WS_FAIL });
  }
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
  const family = q.get("family") === "local" ? "local" : "cloud";
  const product = FAMILY_PRODUCTS[family].find((p) => p === q.get("product"));
  const start: ConnectStart = { family, mode: (q.get("mode") ?? "user") as CloudMode, ...(product ? { product } : {}), ...(q.get("task") ? { task: q.get("task")! } : {}) };
  return <div className="h-screen w-full bg-background">{ready && <AgentConnect channel={CHANNEL} start={start} onClose={() => undefined} canPoll />}</div>;
}
