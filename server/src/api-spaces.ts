import { PATH_SPACE, PATH_SPACE_DATA, PATH_SPACE_STATE, PATH_SPACES, demoteTab } from "@hx-aioa/protocol";
import { CODE_FORBIDDEN, CODE_NOT_FOUND, DELETE, ERR_FORBIDDEN, ERR_NO_RESOURCE, GET, POST, PUT, RECENT_SCAN } from "./constants";
import { ownerFeed } from "./room-access";
import { OWNER, ROOM, type ReqCtx, type Route, keyIdOf, route } from "./core";
import { fail, json, readJson } from "./http";
import { resolveSpaceData } from "./space-data";
import { clientOfUrl, pushSpace } from "./plugins/client";
import { personOf } from "./plugins/who";
import { seesSpace, spacesOf } from "./plugins/widgets";
import { RESERVED_SPACE_PREFIX } from "./spaces";

const notFound = () => fail(404, ERR_NO_RESOURCE, CODE_NOT_FOUND);
const idParam = (c: ReqCtx) => decodeURIComponent(c.params[0] ?? "");

// 主人与子号按账号看 (#200, 见 seesSpace); key 不能读
async function listSpaces(c: ReqCtx): Promise<Response> {
  const uid = personOf(c.core, c.who);
  if (!uid) return fail(403, ERR_FORBIDDEN, CODE_FORBIDDEN);
  return json({ spaces: await spacesOf(c.core, uid, c.who.owner, clientOfUrl(c.url)) });
}

// 组件空间的面板是清单里的静态声明, 子号读到的数据不含主人的指标与消息
async function spaceData(c: ReqCtx): Promise<Response> {
  const uid = personOf(c.core, c.who);
  const id = idParam(c);
  if (!uid || !seesSpace(c.core, uid, c.who.owner, id)) return notFound();
  const space = await c.core.spaces.get(id);
  if (!space) return notFound();
  if (!c.who.owner) return json({ id, generatedAt: Date.now(), values: [], events: [] });
  return json(resolveSpaceData(space, c.core.metrics, ownerFeed(c.core, await c.core.store.recent(RECENT_SCAN))));
}

// 接受 Space 本体, 或 { space } 包一层 (to 字段待多账号落地)
async function putSpace(c: ReqCtx): Promise<Response> {
  const body = (await readJson(c.req)) as Record<string, unknown> | undefined;
  const raw = body && typeof body === "object" && "space" in body ? body.space : body;
  // 插件组件空间 (widgets:) 只由服务端按插件启用状态落成, 主人与 Agent 都不能写
  if (raw && typeof raw === "object" && String((raw as { id?: unknown }).id ?? "").startsWith(RESERVED_SPACE_PREFIX)) return fail(400, `${RESERVED_SPACE_PREFIX} 开头的工作台由插件组件生成, 不能手动写`);
  const origin = c.who.owner ? "manual" : `key:${keyIdOf(c.who)}`;
  // Agent 下发的空间不能抢顶部标签 (tab: "primary" 降为 auto, #139); 主人手动的照收
  const r = await c.core.spaces.put(c.who.owner ? raw : demoteTab(raw), origin);
  if ("errors" in r) return fail(400, "布局校验失败", undefined, { errors: r.errors });
  pushSpace(c.core, r.space);
  return json({ ok: true, delivered: 1 });
}

export const SPACE_ROUTES: Route[] = [
  route(GET, PATH_SPACES, ROOM, listSpaces),
  route(POST, PATH_SPACES, "spaces:write", putSpace),
  route(DELETE, PATH_SPACE, OWNER, async (c) => {
    const id = idParam(c);
    if (!(await c.core.spaces.remove(id))) return notFound();
    c.core.sockets.toV1Clients({ t: "space_update", id, deleted: true });
    return json({ ok: true });
  }),
  route(PUT, PATH_SPACE_STATE, OWNER, async (c) => {
    const r = await c.core.spaces.setState(idParam(c), await readJson(c.req));
    if (r === null) return notFound();
    if (typeof r === "string") return fail(400, r);
    // 其他设备同步排序与尺寸
    pushSpace(c.core, r);
    return json({ space: r });
  }),
  route(GET, PATH_SPACE_DATA, ROOM, spaceData),
];
