import { API_V1, GH_SERVICE, feedTagsOf, HEADER_GUIDE_VERSION, HEADER_SKILL, HEADER_SKILL_WANT, PATH_AGENT_GUIDE, PATH_AGENT_GUIDE_ACK, PATH_AGENT_FEED_TAGS, PATH_PROMPTS, type ChatAgent, type ChatMeta, type GuideFrame, type RouteInfo } from "@hx-aioa/protocol";
import { agentJoined } from "./agent-joined";
import { agentGuide } from "./agent-prompt";
import { noteSkill } from "./agent-want";
import { baseOf, saveAgents } from "./api-chats";
import { messageInput } from "./api-events";
import { GET } from "./constants";
import type { Core, Principal } from "./core";
import { sayPart } from "./prompts/book";
import { sendFrame } from "./sockets";

// 指令更新通知: 服务端以 "指令更新" 身份发到 Agent 所在的群, 不响铃
const NOTICE_SOURCE = { id: "system:guide", name: "指令更新", icon: "refresh-cw" };
const NOTICE_ROUTE: RouteInfo = { action: "silent", channels: ["ws"], reason: "指令更新" };
const CLI_UA = /hxaioa-cli\/([\w.-]+)/;
const API_CLIENT = "接口";
const SWITCHING = 101;
// 拉指令 / 报到本身不触发 "请更新" 通知
const QUIET_PATHS = [PATH_AGENT_GUIDE, PATH_AGENT_GUIDE_ACK, PATH_AGENT_FEED_TAGS];
// 这些接口改的东西会进专属指令 (群资料, Agent, 插件, GitHub 授权, 提示词覆盖)
const GUIDE_INPUTS = [`${API_V1}/chats/`, `${API_V1}/plugins`, `${API_V1}/plugin-allow`, `${API_V1}/gh/`, PATH_PROMPTS];

/** 专属指令: 插件 Agent 带插件提示词, 信息流群带 feed 格式。 */
export function guideFor(core: Core, base: string, channel: string, agent: ChatAgent) {
  const meta = core.chats.chat(channel);
  const title = meta?.title || channel;
  const plugin = agent.plugin ? core.plugins.promptFor(agent.plugin, base, channel, title, core.l2a.grants(core.users.ownerId(), agent.plugin, GH_SERVICE), core.prompts) : undefined;
  return agentGuide(base, channel, title, agent, plugin, meta?.view, feedTagsOf(meta).tags, core.prompts);
}

/** 这把 key 对应的云 Agent。 */
export function agentOfKey(core: Core, keyId: string): { meta: ChatMeta; agent: ChatAgent } | null {
  return core.chats.byKey(keyId);
}

/** UA 里认出 hxaioa 命令行及版本, 否则算直接调接口。 */
export function clientOf(req: Request): string {
  const m = CLI_UA.exec(req.headers.get("User-Agent") ?? "");
  return m ? `hxaioa ${m[1]}` : API_CLIENT;
}

function replace(core: Core, meta: ChatMeta, agent: ChatAgent): void {
  saveAgents(core, meta.channel, (meta.agents ?? []).map((x) => (x.keyId === agent.keyId ? agent : x)));
}

export async function notice(core: Core, channel: string, text: string): Promise<void> {
  const input = messageInput({ text });
  if (typeof input === "string") return;
  input.channel = channel;
  await core.pipeline.fromInput(input, { source: NOTICE_SOURCE }, NOTICE_ROUTE);
}

// 指令变旧: 标待更新, 群里记一笔, 在线的长连立刻收到 guide 帧 (hxaioa watch 退出码 3)
async function markStale(core: Core, meta: ChatMeta, agent: ChatAgent, version: string): Promise<void> {
  replace(core, meta, { ...agent, notified: version, pending: true });
  for (const ws of core.sockets.chatSockets(agent.keyId)) sendFrame(ws, { t: "guide", channel: meta.channel, version } satisfies GuideFrame);
  await notice(core, meta.channel, sayPart(core.prompts, "group-notices", "stale", { name: agent.name, version, guidePath: PATH_AGENT_GUIDE, ackPath: PATH_AGENT_GUIDE_ACK }));
}

// 仅推送的 Agent (#168) 不读专属指令, 不发 "指令已更新"
const isStale = (agent: ChatAgent, version: string) => agent.mode !== "push" && !!agent.joined && agent.version !== version && agent.notified !== version;

/** 主人改完设置后马上查一遍所有已报到的 Agent, 不等它下次来请求。 */
export async function refreshGuides(core: Core, base: string): Promise<void> {
  for (const meta of core.chats.chats()) {
    for (const agent of meta.agents ?? []) {
      // 上报过 skill 版本的 Agent 不用专属指令
      if (agent.skills) continue;
      const g = guideFor(core, base, meta.channel, agent);
      if (isStale(agent, g.version)) await markStale(core, core.chats.chat(meta.channel) ?? meta, agent, g.version);
    }
  }
}

/**
 * Agent 的每个请求: 响应头带上当前指令版本 (hxaioa 据此提示更新);
 * 已报到过的 Agent 指令版本变了, 在群里发一次通知, 标成待更新。
 * 主人 (或群管理) 的写请求成功后, 立刻检查全部 Agent 的指令。
 */
export async function stampGuide(core: Core, req: Request, url: URL, who: Principal, res: Response): Promise<Response> {
  if (res.status === SWITCHING) return res;
  if (who.owner || who.member) {
    if (req.method !== GET && res.ok && GUIDE_INPUTS.some((p) => url.pathname.startsWith(p))) await refreshGuides(core, baseOf(url));
    return res;
  }
  const hit = agentOfKey(core, who.key.id);
  if (!hit) return res;
  const { meta, agent } = hit;
  const out = new Response(res.body, res);
  out.headers.set(HEADER_SKILL_WANT, await noteSkill(core, req, meta, agent));
  if (req.headers.has(HEADER_SKILL)) return out;
  const g = guideFor(core, baseOf(url), meta.channel, agent);
  out.headers.set(HEADER_GUIDE_VERSION, g.version);
  if (isStale(agent, g.version) && !QUIET_PATHS.includes(url.pathname)) await markStale(core, meta, agent, g.version);
  return out;
}

/** 仅推送的 Agent (#168) 不报到: 第一次推送成功 (轮换密钥或改设置后的第一次也算) 就记为已接入。 */
export async function notePushed(core: Core, req: Request, keyId: string): Promise<void> {
  const hit = agentOfKey(core, keyId);
  if (!hit || hit.agent.mode !== "push" || (hit.agent.joined && !hit.agent.pending)) return;
  replace(core, hit.meta, { ...hit.agent, joined: Date.now(), pending: false, client: clientOf(req) });
  if (!hit.agent.joined) await agentJoined(core, hit.meta.channel, core.users.ownerId(), keyId, hit.agent.name);
}

/** 报到成功: 记下版本与客户端; 版本有变时由服务端在群里记一笔, 不用 Agent 自己发。 */
export async function acked(core: Core, req: Request, meta: ChatMeta, agent: ChatAgent, version: string): Promise<void> {
  const client = clientOf(req);
  replace(core, meta, { ...agent, joined: Date.now(), pending: false, version, client, notified: version });
  // 第一次报到即接入完成 (#534); 只有群主能接定时巡群, 所以推给主人
  if (!agent.joined) await agentJoined(core, meta.channel, core.users.ownerId(), agent.keyId, agent.name);
  if (agent.joined && agent.version !== version) await notice(core, meta.channel, sayPart(core.prompts, "group-notices", "acked", { name: agent.name, version, client }));
}
