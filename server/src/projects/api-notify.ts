import { DOMAIN_TARGET_PREFIX, PATH_ME_NOTIFY, parseNotifyPut } from "@hx-aioa/protocol";
import { syncMine } from "../chat-sync";
import { CODE_NOT_FOUND, PUT } from "../constants";
import { ROOM, type ReqCtx, type Route, route } from "../core";
import { ApiFail, json, readJson } from "../http";
import { bad, forbidden, uidOf } from "./access";
import { ERR_NO_DOMAIN } from "./constants";
import { notifyMember } from "./push";

/** PUT /me/notify (#259): 只有项目成员 (群为群成员) 能设; 域的变化随 projects 帧, 群的随 chat_sync。 */
async function putNotify(c: ReqCtx): Promise<Response> {
  const uid = uidOf(c);
  const p = parseNotifyPut(await readJson(c.req));
  if (typeof p === "string") throw bad(p);
  const store = c.core.projects;
  if (p.target.startsWith(DOMAIN_TARGET_PREFIX)) {
    const d = store.domain(p.target.slice(DOMAIN_TARGET_PREFIX.length));
    if (!d || !store.canSee(uid, d.project)) throw new ApiFail(404, CODE_NOT_FOUND, ERR_NO_DOMAIN);
    if (!store.projectRole(d.project, uid)) throw forbidden();
    c.core.projectFeed.change({ projects: [d.project], users: [uid] }, () => store.setNotify(uid, p.target, p.mode));
  } else {
    if (!notifyMember(c.core, p.target, uid)) throw forbidden();
    if (store.setNotify(uid, p.target, p.mode)) syncMine(c.core, p.target, uid);
  }
  return json(p);
}

export const NOTIFY_ROUTES: Route[] = [route(PUT, PATH_ME_NOTIFY, ROOM, putNotify)];
