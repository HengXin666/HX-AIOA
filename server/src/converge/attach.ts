import { PATH_CTX_GRANT_ATTACH, unsortedAttachNote, type CtxGrant, type TopicUnsortedAttached } from "@hx-aioa/protocol";
import { CODE_CONFLICT, CODE_NOT_FOUND, POST } from "../constants";
import { ROOM, route, type Core, type ReqCtx, type Route } from "../core";
import { ApiFail, json } from "../http";
import { bad, body, idParam, uidOf } from "../projects/access";
import { roleIn } from "../room-access";
import { topicNote } from "../topic/service";
import { moveBridge } from "../ctx/pool";
import { pushBots } from "../ctx/mention";
import { unsortedAttach } from "./points";

// 未归类挂到议题 (#2594): 把一把整群派活令牌的范围收进本群进行中的议题; 只动这一把令牌 (内存令牌表 + 一次写), 不读库, 不动消息

/** 挂上: 切点 topic.unsorted.attach 放行后复用 moveBridge (直送过接入说明的留在原上游对话, 其余清掉, 下一次 @ 按议题新开), 议题里记一句, 各端就地换。 */
export async function attachUnsorted(core: Core, uid: string, g: CtxGrant | undefined, topic: number, owner: boolean, now = Date.now()): Promise<TopicUnsortedAttached> {
  if (!g || g.scope.kind !== "room") throw new ApiFail(404, CODE_NOT_FOUND, "外接令牌不存在");
  const t = core.chats.topics.get(topic) ?? undefined;
  const out = unsortedAttach(core, { grant: g, by: uid, ...(t ? { topic: t } : {}), issuer: g.uid === uid, owner, now });
  if (out.deny) throw new ApiFail(409, CODE_CONFLICT, out.deny);
  const next = moveBridge(core, g, g.scope.channel, topic);
  pushBots(core, [next]);
  const who = core.users.get(uid);
  if (t) await topicNote(core, t, unsortedAttachNote(who?.display || who?.name || uid, g.name)).catch(() => undefined);
  return { gid: g.id, topic };
}

async function attach(c: ReqCtx): Promise<Response> {
  const uid = uidOf(c);
  const topic = (await body(c)).topic;
  if (typeof topic !== "number" || !Number.isInteger(topic) || topic <= 0) throw bad("topic 要是议题 id");
  const g = c.core.ctx.store.grant(idParam(c)) ?? undefined;
  const s = g?.scope;
  return json(await attachUnsorted(c.core, uid, g, topic, !!s && s.kind === "room" && roleIn(c.core, c.who, s.channel) === "owner"));
}

export const UNSORTED_ATTACH_ROUTES: Route[] = [route(POST, PATH_CTX_GRANT_ATTACH, ROOM, attach)];
