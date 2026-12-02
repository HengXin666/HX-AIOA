import { PATH_SENSE, PERM_LOCATION, type SenseItem, type SenseList } from "@hx-aioa/protocol";
import { GET } from "../constants";
import { ROOM, type ReqCtx, type Route, route } from "../core";
import { json } from "../http";
import { acct } from "./allow-common";

/** GET /sense: 本账号启用, 清单声明了 device.location 的插件的要求 (只给主人与子号自己, 手机据此注册围栏)。 */
function list(c: ReqCtx): Response {
  const uid = acct(c);
  const k = c.core.kernel;
  const items: SenseItem[] = c.core.l2a.sense
    .list(uid)
    .filter((r) => k.isEnabled(uid, r.plugin) && (k.get(r.plugin)?.manifest.permissions ?? []).includes(PERM_LOCATION))
    .map((r) => ({ plugin: r.plugin, name: k.get(r.plugin)?.manifest.name ?? r.plugin, spec: r.spec }));
  return json({ items } satisfies SenseList);
}

export const SENSE_ROUTES: Route[] = [route(GET, PATH_SENSE, ROOM, list)];
