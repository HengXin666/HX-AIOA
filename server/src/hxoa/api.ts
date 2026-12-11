import {
  HXOA_PLUGIN,
  PATH_HXOA,
  PATH_HXOA_ACTIVITY,
  PATH_HXOA_BROWSE,
  PATH_HXOA_MKDIR,
  PATH_HXOA_ONE,
  PATH_HXOA_STATE,
  PATH_HXOA_TOKEN,
  PATH_HXOA_TOKEN_MERGE,
  PATH_HXOA_TOKEN_PROMPT,
  PATH_HXOA_WS,
  PATH_HXOA_WS_HOME,
  PATH_HXOA_WS_ONE,
  PATH_HXOA_WS_TOKENS,
  isHxoaId,
  parseHxoaConn,
  parseHxoaHomeName,
  parseHxoaLabel,
  parseHxoaMkdir,
  parseHxoaWs,
  parseHxoaWsPatch,
} from "@hx-aioa/protocol";
import { DELETE, GET, PATCH, POST } from "../constants";
import { CODE_FORBIDDEN, ERR_FORBIDDEN } from "../constants";
import { type Handler, type ReqCtx, ROOM, type Route, route } from "../core";
import { fail, json, readJson } from "../http";
import { personOf } from "../plugins/who";
import type { HxoaHub } from "./plugin";
import type { HxoaService } from "./service";

/** 请求方账号自己的 hxoa 接入; 启用门控由插件宿主统一做 (看调用者账号的启用)。 */
const hxoaOf = (c: ReqCtx): HxoaService => (c.core.l2a.get(HXOA_PLUGIN) as HxoaHub).of(personOf(c.core, c.who) ?? "");
// 只有账号本人 (主人或子号) 能用: 管理令牌等于那台机器的远程控制权, 不开放给 Agent 的 key
const r = (method: string, path: string, h: Handler) =>
  route(method, path, ROOM, (c) => {
    const uid = personOf(c.core, c.who);
    return uid ? h(c) : fail(403, ERR_FORBIDDEN, CODE_FORBIDDEN);
  });
const arg = (c: ReqCtx, i: number) => decodeURIComponent(c.params[i] ?? "");
const idOf = (c: ReqCtx) => arg(c, 0);
const OK = { ok: true };
const BAD_ID = "id 不对";

/** 工作区 / 令牌 id 要拼进 hxoa 的路径, 先校验。 */
const sub = (h: (c: ReqCtx, sid: string) => Promise<Response>): Handler => (c) => {
  const sid = arg(c, 1);
  return isHxoaId(sid) ? h(c, sid) : fail(400, BAD_ID);
};

export const HXOA_ROUTES: Route[] = [
  r(GET, PATH_HXOA, async (c) => json({ conns: await hxoaOf(c).list() })),
  r(POST, PATH_HXOA, async (c) => {
    const input = parseHxoaConn(await readJson(c.req));
    if (typeof input === "string") return fail(400, input);
    return json(await hxoaOf(c).add(input));
  }),
  r(PATCH, PATH_HXOA_ONE, async (c) => {
    const b = (await readJson(c.req)) as { name?: unknown } | undefined;
    const name = typeof b?.name === "string" ? b.name.trim() : "";
    if (!name || name.length > 40) return fail(400, "name 为 1 到 40 字");
    hxoaOf(c).rename(idOf(c), name);
    return json(OK);
  }),
  r(DELETE, PATH_HXOA_ONE, async (c) => json({ ok: hxoaOf(c).remove(idOf(c)) })),
  r(GET, PATH_HXOA_STATE, async (c) => json(await hxoaOf(c).state(idOf(c)))),
  // 实时活动 (#438): hxoa 2.14.0 以下回 404, code 为 hxoa_old
  r(GET, PATH_HXOA_ACTIVITY, async (c) => json(await hxoaOf(c).activity(idOf(c)))),
  r(GET, PATH_HXOA_BROWSE, async (c) => json(await hxoaOf(c).browse(idOf(c), c.url.searchParams.get("path") ?? ""))),
  r(POST, PATH_HXOA_MKDIR, async (c) => {
    const input = parseHxoaMkdir(await readJson(c.req));
    if (typeof input === "string") return fail(400, input);
    return json(await hxoaOf(c).mkdir(idOf(c), input.parent, input.name));
  }),
  r(POST, PATH_HXOA_WS, async (c) => {
    const input = parseHxoaWs(await readJson(c.req));
    if (typeof input === "string") return fail(400, input);
    return json(await hxoaOf(c).addWorkspace(idOf(c), input));
  }),
  r(
    PATCH,
    PATH_HXOA_WS_ONE,
    sub(async (c, ws) => {
      const patch = parseHxoaWsPatch(await readJson(c.req));
      if (typeof patch === "string") return fail(400, patch);
      await hxoaOf(c).patchWorkspace(idOf(c), ws, patch);
      return json(OK);
    }),
  ),
  r(
    DELETE,
    PATH_HXOA_WS_ONE,
    sub(async (c, ws) => {
      await hxoaOf(c).deleteWorkspace(idOf(c), ws);
      return json(OK);
    }),
  ),
  r(
    POST,
    PATH_HXOA_WS_HOME,
    sub(async (c, ws) => {
      const name = parseHxoaHomeName(await readJson(c.req));
      if (typeof name !== "string") return fail(400, name.error);
      return json(await hxoaOf(c).newHome(idOf(c), ws, name));
    }),
  ),
  r(
    POST,
    PATH_HXOA_WS_TOKENS,
    sub(async (c, ws) => {
      const label = parseHxoaLabel(await readJson(c.req));
      if (!label) return fail(400, "身份名只能用字母数字 . _ -, 最长 32");
      return json(await hxoaOf(c).addToken(idOf(c), ws, label));
    }),
  ),
  r(GET, PATH_HXOA_TOKEN_PROMPT, sub(async (c, tok) => json(await hxoaOf(c).prompt(idOf(c), tok)))),
  r(POST, PATH_HXOA_TOKEN_MERGE, sub(async (c, tok) => json(await hxoaOf(c).merge(idOf(c), tok)))),
  r(
    DELETE,
    PATH_HXOA_TOKEN,
    sub(async (c, tok) => {
      await hxoaOf(c).deleteToken(idOf(c), tok);
      return json(OK);
    }),
  ),
];
