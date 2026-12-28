import { ACTIONS_POINT, PATH_PLUGIN_ACTION, PATH_PLUGIN_ACTIONS, actionName, callParams, inputOf, type ActionCall, type PluginActionInfo, type PluginActionList } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_FORBIDDEN, CODE_NOT_FOUND, DELETE, GET, POST } from "../constants";
import { allowed, type Core, type ReqCtx, ROOM, type Route, route } from "../core";
import { aop } from "../aop/run";
import { ApiFail, json, pathParam, readJson } from "../http";
import { effective, pluginParam } from "./allow-common";
import { extWritable } from "./ext";
import { dataAcctOf, keyDataAcct } from "./who";

const JSON_TYPE = "application/json";
type Entry = ReturnType<typeof effective>[number];
export type ActionOut = { status: number; body: unknown };

// 外部接入 key 只能用清单标了 ext 的动作, 只读的再去掉写动作 (同 MCP); 其余身份由动作映射的路由自己按 need 与群身份判
const extKey = (c: ReqCtx) => !c.who.owner && !c.who.member && !!c.who.key.ext;
const readOnly = (c: ReqCtx) => extKey(c) && !extWritable(c.who);
/** 这把身份能不能执行某条写动作 (按动作全名判, #2273); 列表与执行用同一个判定, 外接令牌按它颁发时放行的 actions。 */
export type WriteGate = (action: string) => boolean;
const writeGate = (c: ReqCtx): WriteGate => {
  const ro = readOnly(c);
  return () => !ro;
};
const usable = (c: ReqCtx, e: Entry) => (e.call || c.core.l2a.hasAction(e.plugin, actionName(e.plugin, e.id))) && (!extKey(c) || e.ext === true);

const infoOf = (e: Entry): PluginActionInfo => ({
  plugin: e.plugin,
  name: e.id,
  action: actionName(e.plugin, e.id),
  title: e.title ?? e.id,
  ...(e.summary ? { summary: e.summary } : {}),
  write: e.write === true,
  input: inputOf(e.input),
});

/** 某账号启用的插件与它们能用的动作短名 (专属指令与 next 简报列出, 只陈述事实; 只读内存)。 */
export function enabledActions(core: Core, uid: string): { id: string; name: string; actions: string[] }[] {
  const by = new Map<string, string[]>();
  // 单测与工具里的最小 Core 可能没有插件内核
  for (const e of core.kernel?.contributions(uid, ACTIONS_POINT) ?? []) {
    const name = actionName(e.plugin, e.c.id);
    if (e.c.call || core.l2a?.hasAction(e.plugin, name)) (by.get(e.plugin) ?? by.set(e.plugin, []).get(e.plugin)!).push(name);
  }
  return [...by].map(([id, actions]) => ({ id, name: core.kernel.get(id)?.manifest.name ?? id, actions }));
}

/** 群 Agent (按 key id) 所属账号的插件与动作; 没有插件内核的最小 Core 给空。 */
export const agentActions = (core: Core, keyId: string) => (core.kernel && core.users ? enabledActions(core, keyDataAcct(core, keyId)) : []);

/** 调用者所属账号启用的插件里, 这把身份能用的动作 (只读内存, 不碰库); 写动作只列 canWrite 放行的。 */
export function actionsFor(c: ReqCtx, canWrite = writeGate(c)): PluginActionInfo[] {
  return effective(c, dataAcctOf(c.core, c.who), ACTIONS_POINT)
    .filter((e) => usable(c, e) && (!e.write || canWrite(e.id)))
    .map(infoOf);
}

async function bodyOf(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { text };
  }
}

/** core:plugin-action-route: 按 call 代调插件自己登记的路由, 权限照那条路由的 need。 */
async function viaRoute(c: ReqCtx, plugin: string, call: ActionCall, args: Record<string, unknown>): Promise<ActionOut> {
  const rest = { ...args };
  let path = call.path;
  for (const p of callParams(call.path)) {
    const v = rest[p];
    if (v === undefined || v === null || v === "") throw new ApiFail(400, CODE_BAD_REQUEST, `缺少入参 ${p}`);
    path = path.replace(`{${p}}`, encodeURIComponent(String(v)));
    delete rest[p];
  }
  const url = new URL(path, c.url);
  const inQuery = call.method === GET || call.method === DELETE;
  if (inQuery) for (const [k, v] of Object.entries(rest)) if (v !== undefined && v !== null) url.searchParams.set(k, typeof v === "object" ? JSON.stringify(v) : String(v));
  const r = c.core.l2a.routesOf(plugin).find((x) => x.method === call.method && x.re.test(url.pathname));
  if (!r) throw new ApiFail(404, CODE_NOT_FOUND, `插件 ${plugin} 没有登记 ${call.method} ${call.path}`);
  if (!allowed(c.who, r.need)) throw new ApiFail(403, CODE_FORBIDDEN, "没有权限执行这个动作");
  const req = new Request(url, { method: call.method, headers: { "content-type": JSON_TYPE }, ...(inQuery ? {} : { body: JSON.stringify(rest) }) });
  const res = await r.handler({ req, url, params: r.re.exec(url.pathname)!.slice(1), who: c.who, core: c.core });
  return { status: res.status, body: await bodyOf(res) };
}

/** 执行一条动作 (MCP 也走这里): 切点 plugin.action.run 包在外面。 */
export async function runAction(c: ReqCtx, plugin: string, name: string, args: Record<string, unknown>, canWrite = writeGate(c)): Promise<ActionOut> {
  const uid = dataAcctOf(c.core, c.who);
  const e = effective(c, uid, ACTIONS_POINT).find((x) => x.plugin === plugin && actionName(plugin, x.id) === actionName(plugin, name));
  if (!e || !usable(c, e)) throw new ApiFail(404, CODE_NOT_FOUND, offText(c, uid, plugin) ?? "没有这个动作, 或插件没启用");
  if (e.write && !canWrite(e.id)) throw new ApiFail(403, CODE_FORBIDDEN, `这把密钥不能执行写动作 ${e.id}`);
  const action = actionName(plugin, e.id);
  return aop.run(c.core, "plugin.action.run", { uid, plugin, action, write: e.write === true, args }, async (x) =>
    e.call ? viaRoute(c, x.plugin, e.call, x.args) : { status: 200, body: await c.core.l2a.action(x.plugin, x.action, x.uid, x.args, c) },
  );
}

// 插件在白名单里却没给这个账号启用: 按清单名说 "<名称>没启用"
function offText(c: ReqCtx, uid: string, plugin: string): string | null {
  const row = c.core.kernel.get(plugin);
  return row && !c.core.kernel.isEnabled(uid, plugin) ? `${row.manifest.name ?? plugin}没启用` : null;
}

function list(c: ReqCtx): Response {
  return json({ actions: actionsFor(c) } satisfies PluginActionList);
}

/** 读 POST 正文里的入参对象; 空正文当 {}。 */
export async function argsOf(req: Request): Promise<Record<string, unknown>> {
  const raw = (await readJson(req).catch(() => null)) as unknown;
  if (raw !== null && raw !== undefined && (typeof raw !== "object" || Array.isArray(raw))) throw new ApiFail(400, CODE_BAD_REQUEST, "入参要是 JSON 对象");
  return (raw ?? {}) as Record<string, unknown>;
}

async function exec(c: ReqCtx): Promise<Response> {
  const out = await runAction(c, pluginParam(c), pathParam(c.params, 1), await argsOf(c.req));
  return json(out.body, out.status);
}

export const ACTION_ROUTES: Route[] = [route(GET, PATH_PLUGIN_ACTIONS, ROOM, list), route(POST, PATH_PLUGIN_ACTION, ROOM, exec)];
