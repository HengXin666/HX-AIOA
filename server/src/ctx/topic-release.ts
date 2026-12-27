import { PATH_CTX_GRANT_RELEASE, TOPIC_AGENT_RELEASES, topicReleaseCore, type CtxGrant, type CtxGrantReleased, type TopicAgentRelease } from "@hx-aioa/protocol";
import { CODE_CONFLICT, CODE_FORBIDDEN, CODE_NOT_FOUND, POST } from "../constants";
import { ROOM, type Core, type ReqCtx, type Route, route } from "../core";
import { ApiFail, json, readJson } from "../http";
import type { CtxReq } from "./route";
import { bad, body, idParam, uidOf } from "../projects/access";
import { roleIn } from "../room-access";
import { topicNote } from "../topic/service";
import { revokeGrant } from "./grant-points";
import { anchored } from "./bridge-anchor";
import { aop } from "../aop/run";
import { pushBots } from "./mention";
import { errCtxPermMissing, ERR_CTX_RELEASE_ACTION, ERR_CTX_RELEASE_SCOPE, ERR_CTX_RELEASE_WHO } from "./constants";

const DISPATCH = "dispatch";
const ACTION_TEXT: Record<TopicAgentRelease, string> = { revoke: "删除了", room: "让它回到群里待命:" };

/** 结议题时议题里接入的 Agent (#881, 切点 agent.topic.release): 一起删除, 或回到群里 (同一令牌, 范围放宽到群, 清掉旧上游对话, 下一次群里 @ 时新开对话初始化)。 */
async function release(c: ReqCtx): Promise<Response> {
  const uid = uidOf(c);
  const g = c.core.ctx.store.grant(idParam(c));
  const s = g?.scope;
  return json(await releaseAs(c.core, uid, g ?? undefined, (await body(c)).action, !!s && s.kind === "room" && roleIn(c.core, c.who, s.channel) === "owner"));
}

/** 外接令牌经调度接入的 Agent (#893): 有 dispatch 的令牌以颁发人身份让它回群或删除, 只碰颁发人自己接入的 (issuer 判)。 */
async function releaseByCtx(c: CtxReq): Promise<Response> {
  if (!c.grant.perms.includes(DISPATCH)) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing(DISPATCH));
  const g = c.core.ctx.store.grant(decodeURIComponent(c.params[0] ?? ""));
  return json(await releaseAs(c.core, c.grant.uid, g?.uid === c.grant.uid ? g : undefined, (await readJson(c.req) as Record<string, unknown>).action, false));
}

async function releaseAs(core: Core, uid: string, g: CtxGrant | undefined, act: unknown, owner: boolean): Promise<CtxGrantReleased> {
  const s = g?.scope;
  if (!g || !s || s.kind !== "room") throw new ApiFail(404, CODE_NOT_FOUND, "外接令牌不存在");
  const action = act as TopicAgentRelease;
  if (!TOPIC_AGENT_RELEASES.includes(action)) throw bad(ERR_CTX_RELEASE_ACTION);
  // #1821: 删除不看状态, 议题开着, 群里待命 (没议题) 都能收回; 回到群里只对接在议题里的有意义
  if (s.topic === undefined && action === "room") throw new ApiFail(409, CODE_CONFLICT, ERR_CTX_RELEASE_SCOPE);
  const t = s.topic !== undefined ? core.chats.topics.get(s.topic) : undefined;
  const x = { grant: g, by: uid, topic: s.topic ?? 0, action, issuer: g.uid === uid, owner };
  const out = await aop.run(core, "agent.topic.release", x, async (y) => ({ allow: topicReleaseCore(y) }));
  if (!out.allow) throw new ApiFail(403, CODE_FORBIDDEN, out.reason || ERR_CTX_RELEASE_WHO);
  const revoked = action === "revoke" ? (await revokeGrant(core, g, s.topic !== undefined ? "topic" : "revoke")).revoked : (backToRoom(core, g, uid), undefined);
  const who = core.users.get(uid);
  if (t) await topicNote(core, t, `${who?.display || who?.name || uid} ${ACTION_TEXT[action]} ${g.name}`).catch(() => undefined);
  return { action, ...(revoked !== undefined ? { revoked } : {}) };
}

/** 回到群里: 范围去掉议题, 记下谁何时从哪个议题放的; 直送过接入说明的留在那个对话 (#2107, 新对话会被拒接), 其余清掉记下的上游对话, 下一次 @ 在同一网关账号下新开。 */
function backToRoom(core: Core, g: CtxGrant, by: string, now = Date.now()): void {
  const s = g.scope as Extract<CtxGrant["scope"], { kind: "room" }>;
  const { projectId: _old, ...target } = g.target ?? ({} as NonNullable<CtxGrant["target"]>);
  core.ctx.store.update({ ...g, scope: { kind: "room", channel: s.channel }, released: { by, at: now, topic: s.topic! }, ...(g.target ? { target: anchored(g) ? g.target : target } : {}) });
  core.ctx.store.dropSessions(g.id);
  pushBots(core, [g]); // 放回群里: 各端就地换在读 (#1913)
}

/** 连带删除 (#881 兜底): 议题被删 (删群, 清空) 后, 范围还指着已不在的议题的令牌一并吊销, 不留悬空授权。 */
export async function dropTopicGrants(core: Core, room: string): Promise<number> {
  // 没装外接令牌服务的 core (单测, 插件清理) 没有令牌可吊销 (#891)
  const store = core.ctx?.store;
  if (!store) return 0;
  let n = 0;
  for (const g of store.roomGrants(room)) {
    const s = g.scope;
    if (s.kind === "room" && s.topic !== undefined && !core.chats.topics.get(s.topic) && (await revokeGrant(core, g, "topic")).revoked) n++;
  }
  return n;
}

export const CTX_RELEASE_ROUTES: Route[] = [route(POST, PATH_CTX_GRANT_RELEASE, ROOM, release)];

export const releaseRouteByCtx = releaseByCtx;
