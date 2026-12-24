import {
  HEADER_GUIDE_VERSION,
  PATH_AGENT_FEED_TAGS,
  PATH_AGENT_GUIDE,
  PATH_AGENT_GUIDE_ACK,
  type ChatAgent,
  type ChatMeta,
  type GuideFrame,
  type Scope,
} from "@hx-aioa/protocol";
import { checkIn, clientOf } from "./agent-checkin";
import { guideFor, notice } from "./agent-sync";
import { agentByKey, baseOf, saveAgents } from "./api-chats";
import { touchAgent } from "./api-presence";
import { GET, POST } from "./constants";
import { type Core, type ReqCtx, type Route, route } from "./core";
import { fail, json, readJson } from "./http";
import { autoUpgrade } from "./plugins/update";
import { sayPart } from "./prompts/book";
import { sendFrame } from "./sockets";
import { viaOp } from "./aop/op";

/**
 * 旧 Agent 的专属指令路径 (#585): 没上报过 skill 的完整接入还靠它。整块可单独删掉,
 * 删时去掉 agent-sync 里对 refreshGuides / stampLegacyGuide 的调用, 以及 api.ts 注册的 LEGACY_GUIDE_ROUTES。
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
export async function stampLegacyGuide(core: Core, url: URL, meta: ChatMeta, agent: ChatAgent, out: Response): Promise<Response> {
  const g = guideFor(core, baseOf(url), meta.channel, agent);
  out.headers.set(HEADER_GUIDE_VERSION, g.version);
  if (isStale(agent, g.version) && !QUIET_PATHS.includes(url.pathname)) await markStale(core, meta, agent, g.version);
  return out;
}

/** 报到成功: 记下版本与客户端; 版本有变时由服务端在群里记一笔, 不用 Agent 自己发。 */
export async function acked(core: Core, req: Request, meta: ChatMeta, agent: ChatAgent, version: string): Promise<void> {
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
  const g = guideFor(c.core, baseOf(c.url), channel, agent);
  return new Response(g.text, { headers: { "Content-Type": MARKDOWN, [HEADER_GUIDE_VERSION]: g.version } });
}

async function agentAck(c: ReqCtx): Promise<Response> {
  const { channel, meta, agent } = agentByKey(c);
  const raw = await readJson(c.req);
  const g = guideFor(c.core, baseOf(c.url), channel, agent);
  if (!isObj(raw) || raw.version !== g.version) return fail(409, sayPart(c.core.prompts, "api-errors", "conflict", { version: g.version, guidePath: PATH_AGENT_GUIDE }));
  await acked(c.core, c.req, meta, agent, g.version);
  return json({ ok: true, version: g.version });
}

// 打印指引与报到都是 Agent 能力 patrol.guide (hxaioa guide [--ack])
const OP_GUIDE = "patrol.guide";
export const LEGACY_GUIDE_ROUTES: Route[] = [route(GET, PATH_AGENT_GUIDE, SEND_SCOPE, viaOp(OP_GUIDE, agentGuideOf)), route(POST, PATH_AGENT_GUIDE_ACK, SEND_SCOPE, viaOp(OP_GUIDE, agentAck))];
