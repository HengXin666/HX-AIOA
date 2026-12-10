import { checksIn, needsCheckIn, type ChatAgent, type CheckInVia } from "@hx-aioa/protocol";
import { agentOrigin } from "./agent-source";
import { agentJoined } from "./agent-joined";
import { saveAgents } from "./api-chats";
import type { Core } from "./core";

const CLI_UA = /hxaioa-cli\/([\w.-]+)/;
const API_CLIENT = "接口";

/** UA 里认出 hxaioa 命令行及版本, 否则算直接调接口。 */
export function clientOf(req: Request): string {
  const m = CLI_UA.exec(req.headers.get("User-Agent") ?? "");
  return m ? `hxaioa ${m[1]}` : API_CLIENT;
}

/**
 * 报到只有一个入口 (#585): 老 Agent 的 guide --ack, 仅推送的第一次成功发送, 完整接入带 skill 的第一个成功请求。
 * 第一次报到在群里说 "已接入" 并推帧; 重新接入后保留的 joined 只为不重复说, 新密钥仍要重新报到。
 */
export async function checkIn(core: Core, req: Request, keyId: string, via: CheckInVia, extra?: Partial<ChatAgent>): Promise<void> {
  const hit = core.chats.byKey(keyId);
  if (!hit || !checksIn(hit.agent, via)) return;
  // 没有额外要记的, 且已经接入过、不欠更新, 就不重写
  if (!extra && !needsCheckIn(hit.agent)) return;
  const first = !hit.agent.joined;
  const agent: ChatAgent = { ...hit.agent, ...extra, joined: Date.now(), pending: false, client: clientOf(req) };
  saveAgents(core, hit.meta.channel, (hit.meta.agents ?? []).map((x) => (x.keyId === keyId ? agent : x)));
  if (first) await agentJoined(core, hit.meta.channel, core.users.ownerId(), keyId, agentOrigin(core, agent).source);
}
