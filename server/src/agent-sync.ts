import { API_V1, GH_SERVICE, feedTagsOf, HEADER_SKILL, HEADER_SKILL_WANT, PATH_PROMPTS, type ChatAgent, type ChatMeta, type RouteInfo } from "@hx-aioa/protocol";
import { checkIn } from "./agent-checkin";
import { refreshGuides, stampLegacyGuide } from "./agent-guide-legacy";
import { agentGuide } from "./agent-prompt";
import { noteSkill } from "./agent-want";
import { baseOf } from "./api-chats";
import { messageInput } from "./api-events";
import { GET } from "./constants";
import type { Core, Principal } from "./core";
import { sayPart } from "./prompts/book";

// 指令更新通知: 服务端以 "指令更新" 身份发到 Agent 所在的群, 不响铃
const NOTICE_SOURCE = { id: "system:guide", name: "指令更新", icon: "refresh-cw" };
const NOTICE_ROUTE: RouteInfo = { action: "silent", channels: ["ws"], reason: "指令更新" };
const CLI_UA = /hxaioa-cli\/([\w.-]+)/;
const API_CLIENT = "接口";
const SWITCHING = 101;
// 这些接口改的东西会进专属指令 (群资料, Agent, 插件, GitHub 授权, 提示词覆盖)
const GUIDE_INPUTS = [`${API_V1}/chats/`, `${API_V1}/plugins`, `${API_V1}/plugin-allow`, `${API_V1}/gh/`, PATH_PROMPTS];

/** 专属指令: 插件 Agent 带插件提示词, 信息流群带 feed 格式。 */
export function guideFor(core: Core, base: string, channel: string, agent: ChatAgent) {
  const meta = core.chats.chat(channel);
  const title = meta?.title || channel;
  const plugin = agent.plugin ? core.plugins.promptFor(agent.plugin, base, channel, title, core.l2a.grants(core.users.ownerId(), agent.plugin, GH_SERVICE), core.prompts) : undefined;
  return agentGuide(base, channel, title, agent, plugin, meta?.view, feedTagsOf(meta).tags, core.prompts);
}

/** 改名 / 改设置后指令内容变了就标待更新, 等它下次拉取时重新确认 (#585 只此一处)。 */
export function withGuidePending(core: Core, base: string, channel: string, old: ChatAgent, next: ChatAgent): ChatAgent {
  return guideFor(core, base, channel, next).version === guideFor(core, base, channel, old).version ? next : { ...next, pending: true };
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

export async function notice(core: Core, channel: string, text: string): Promise<void> {
  const input = messageInput({ text });
  if (typeof input === "string") return;
  input.channel = channel;
  await core.pipeline.fromInput(input, { source: NOTICE_SOURCE }, NOTICE_ROUTE);
}

/**
 * Agent 的每个请求: 响应头带上当前指令版本 (hxaioa 据此提示更新)。
 * 完整接入: 带 skill 的第一个成功请求就是报到; 旧 Agent 走专属指令, 版本变了在群里通知并标待更新。
 * 主人 (或群管理) 的写请求成功后, 立刻检查全部旧 Agent 的指令。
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
  // 装 skill 本身是 update 请求, 不带这个头; 之后第一个成功请求才报到, 409 过期不算
  if (req.headers.has(HEADER_SKILL)) {
    if (res.ok) await checkIn(core, req, who.key.id, "skill");
    return out;
  }
  return stampLegacyGuide(core, url, meta, agent, out);
}
