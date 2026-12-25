import {
  API_V1,
  GH_SERVICE,
  feedTagsOf,
  HEADER_GUIDE_VERSION,
  HEADER_SKILL,
  HEADER_SKILL_WANT,
  PATH_AGENT_FEED_TAGS,
  PATH_AGENT_GUIDE,
  PATH_AGENT_GUIDE_ACK,
  PATH_PROMPTS,
  type ChatAgent,
  type ChatMeta,
  type GuideFrame,
  type RouteInfo,
  type Scope,
} from "@hx-aioa/protocol";
import { checkIn, clientOf } from "./agent-checkin";
import { agentGuide } from "./agent-prompt";
import { noteSkill } from "./agent-want";
import { agentByKey, baseOf, saveAgents } from "./api-chats";
import { touchAgent } from "./api-presence";
import { messageInput } from "./api-events";
import { GET, POST } from "./constants";
import { type Core, type Principal, type ReqCtx, type Route, route } from "./core";
import { fail, json, readJson } from "./http";
import { sayPart } from "./prompts/book";
import { hintRoute } from "./rules/engine";
import { agentActions } from "./plugins/api-actions";
import { autoUpgrade } from "./plugins/update";
import { sendFrame } from "./sockets";
import { viaOp } from "./aop/op";

// 指令更新通知: 服务端以 "指令更新" 身份发到 Agent 所在的群, 不响铃
const NOTICE_SOURCE = { id: "system:guide", name: "指令更新", icon: "compass" };
const NOTICE_ROUTE: RouteInfo = hintRoute("quiet", "指令更新");
const SWITCHING = 101;
// 这些接口改的东西会进专属指令 (群资料, Agent, 插件, GitHub 授权, 提示词覆盖)
const GUIDE_INPUTS = [`${API_V1}/chats/`, `${API_V1}/plugins`, `${API_V1}/plugin-allow`, `${API_V1}/gh/`, PATH_PROMPTS];

/** 专属指令: 插件 Agent 带插件提示词, 信息流群带 feed 格式。 */
export function guideFor(core: Core, base: string, channel: string, agent: ChatAgent) {
  const meta = core.chats.chat(channel);
  const title = meta?.title || channel;
  const plugin = agent.plugin ? core.plugins.promptFor(agent.plugin, base, channel, title, core.l2a.grants(core.users.ownerId(), agent.plugin, GH_SERVICE), core.prompts) : undefined;
  const plugins = agentActions(core, agent.keyId).map((p) => `- \`${p.id}\` ${p.name}: ${p.actions.join(", ")}`).join("\n");
  return agentGuide(base, channel, title, agent, plugin, meta?.view, feedTagsOf(meta).tags, core.prompts, plugins);
}

/** 改名 / 改设置后指令内容变了就标待更新, 等它下次拉取时重新确认 (#585 只此一处)。 */
export function withGuidePending(core: Core, base: string, channel: string, old: ChatAgent, next: ChatAgent): ChatAgent {
  return guideFor(core, base, channel, next).version === guideFor(core, base, channel, old).version ? next : { ...next, pending: true };
}

/** 这把 key 对应的云 Agent。 */
export function agentOfKey(core: Core, keyId: string): { meta: ChatMeta; agent: ChatAgent } | null {
  return core.chats.byKey(keyId);
}

export async function notice(core: Core, channel: string, text: string): Promise<void> {
  const input = messageInput({ text });
  if (typeof input === "string") return;
  input.channel = channel;
  await core.pipeline.fromInput(input, { source: NOTICE_SOURCE }, NOTICE_ROUTE);
}

/**
 * Agent 的每个请求: 带 skill 的成功请求经 checkIn 报到; 不带 skill 的旧 Agent 响应头带上当前指令版本 (hxaioa 据此提示更新), 版本变了在群里通知并标待更新。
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
  // 首次安装 skill 的 update 请求还不带这个头 (之后的更新会带); 带头的成功请求才报到, 409 过期不算
  if (req.headers.has(HEADER_SKILL)) {
    if (res.ok) await checkIn(core, req, who.key.id, "skill");
    return out;
  }
  return stampOldGuide(core, url, meta, agent, out);
}

/*
 * 没上报过 skill 的旧 Agent 靠专属指令接入 (#585): 拉指令, 报到, 指令变旧时通知。
 * 整段可单独删掉, 删时一并去掉 stampGuide 末尾的 stampOldGuide 与 api.ts 注册的 GUIDE_ROUTES。
 */
const SEND_SCOPE: Scope = "messages:send";
const MARKDOWN = "text/markdown; charset=utf-8";
// 拉指令 / 报到本身不触发 "请更新" 通知
const QUIET_PATHS = [PATH_AGENT_GUIDE, PATH_AGENT_GUIDE_ACK, PATH_AGENT_FEED_TAGS];

function replace(core: Core, meta: ChatMeta, agent: ChatAgent): void {
  saveAgents(core, meta.channel, (meta.agents ?? []).map((x) => (x.keyId === agent.keyId ? agent : x)));
}

// 指令变旧: 标待更新, 群里记一笔, 在线的长连立刻收到 guide 帧 (hxaioa watch 退出码 3)
async function markStale(core: Core, meta: ChatMeta, agent: ChatAgent, version: string): Promise<void> {
  replace(core, meta, { ...agent, notified: version, pending: true });
  for (const ws of core.sockets.chatSockets(agent.keyId)) sendFrame(ws, { t: "guide", channel: meta.channel, version } satisfies GuideFrame);
  await notice(core, meta.channel, sayPart(core.prompts, "group-notices", "stale", { name: agent.name, version, guidePath: PATH_AGENT_GUIDE, ackPath: PATH_AGENT_GUIDE_ACK }));
}

const isStale = (agent: ChatAgent, version: string) => agent.mode !== "push" && !agent.skills && !!agent.joined && agent.version !== version && agent.notified !== version;

/** 主人改完设置后马上查一遍所有已报到的旧 Agent, 不等它下次来请求。 */
export async function refreshGuides(core: Core, base: string): Promise<void> {
  // 信息流标签在 VPS (#1441), 算指令前先取
  await core.chats.feed.load(core);
  for (const meta of core.chats.chats()) {
    for (const agent of meta.agents ?? []) {
      // 上报过 skill 版本的 Agent 不用专属指令
      if (agent.skills) continue;
      const g = guideFor(core, base, meta.channel, agent);
      if (isStale(agent, g.version)) await markStale(core, core.chats.chat(meta.channel) ?? meta, agent, g.version);
    }
  }
}

/** Agent 的每个请求: 响应头带当前指令版本 (hxaioa 据此提示更新); 旧 Agent 版本变了就在群里通知并标待更新。 */
async function stampOldGuide(core: Core, url: URL, meta: ChatMeta, agent: ChatAgent, out: Response): Promise<Response> {
  await core.chats.feed.load(core);
  const g = guideFor(core, baseOf(url), meta.channel, agent);
  out.headers.set(HEADER_GUIDE_VERSION, g.version);
  if (isStale(agent, g.version) && !QUIET_PATHS.includes(url.pathname)) await markStale(core, meta, agent, g.version);
  return out;
}

/** 报到成功: 记下版本与客户端; 版本有变时由服务端在群里记一笔, 不用 Agent 自己发。 */
async function acked(core: Core, req: Request, meta: ChatMeta, agent: ChatAgent, version: string): Promise<void> {
  const changed = !!agent.joined && agent.version !== version;
  await checkIn(core, req, agent.keyId, "ack", { version, notified: version });
  if (changed) await notice(core, meta.channel, sayPart(core.prompts, "group-notices", "acked", { name: agent.name, version, client: clientOf(req) }));
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

async function agentGuideOf(c: ReqCtx): Promise<Response> {
  const { channel, agent } = agentByKey(c);
  touchAgent(c.core, agent.keyId);
  // 插件 Agent 拉指令时顺手做自动更新, 新版提示词当场生效
  if (agent.plugin) await autoUpgrade(c.core, agent.plugin);
  await c.core.chats.feed.load(c.core);
  const g = guideFor(c.core, baseOf(c.url), channel, agent);
  return new Response(g.text, { headers: { "Content-Type": MARKDOWN, [HEADER_GUIDE_VERSION]: g.version } });
}

async function agentAck(c: ReqCtx): Promise<Response> {
  const { channel, meta, agent } = agentByKey(c);
  const raw = await readJson(c.req);
  await c.core.chats.feed.load(c.core);
  const g = guideFor(c.core, baseOf(c.url), channel, agent);
  if (!isObj(raw) || raw.version !== g.version) return fail(409, sayPart(c.core.prompts, "api-errors", "conflict", { version: g.version, guidePath: PATH_AGENT_GUIDE }));
  await acked(c.core, c.req, meta, agent, g.version);
  return json({ ok: true, version: g.version });
}

// 打印指引与报到都是 Agent 能力 patrol.guide (hxaioa guide [--ack])
const OP_GUIDE = "patrol.guide";
export const GUIDE_ROUTES: Route[] = [route(GET, PATH_AGENT_GUIDE, SEND_SCOPE, viaOp(OP_GUIDE, agentGuideOf)), route(POST, PATH_AGENT_GUIDE_ACK, SEND_SCOPE, viaOp(OP_GUIDE, agentAck))];
