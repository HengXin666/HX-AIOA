import {
  MAX_PDATA_BATCH,
  PATH_PDATA_COLL,
  PATH_PDATA_ITEM,
  PDATA_ID_RE,
  PERM_DATA_OWN,
  PERM_READ_PREFIX,
  QUERY_OWNER,
  globMatch,
  shareAllows,
  type ShareRole,
  type Contribution,
  type PDataBatch,
  type PDataBatchResult,
  type PDataPut,
} from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_CONFLICT, CODE_FORBIDDEN, CODE_NOT_FOUND, DELETE, ERR_FORBIDDEN, GET, POST, PUT } from "../constants";
import { ROOM, type ReqCtx, type Route, route } from "../core";
import { ApiFail, fail, json, readJson, pathParam } from "../http";
import { canRead } from "../api-chats";
import { pushPData } from "./notify";
import { checkBody } from "./pdata";
import type { PDataHooks } from "./sdk/types";
import { acctOf, personOf, pluginOfKey } from "./who";

// scope: 按群限制的集合 (插件给了 channelOf), key 只能碰自己白名单里的群 (主人账号下各群共用一个集合); null 表示不限
// hooks: 集合所属服务端插件声明的附加规则 (校验, 规范化, 改后通知), 见 sdk/types.ts 的 PDataHooks
// viewer: 带 ?owner= 读写别人共享给自己的那份 (#204) 时是调用者, acct 是所有者
type Target = { acct: string; plugin: string; coll: Contribution; scope: string[] | null; hooks?: PDataHooks; viewer?: string };

const param = (c: ReqCtx, i: number) => pathParam(c.params, i);
const deny = (text = ERR_FORBIDDEN) => new ApiFail(403, CODE_FORBIDDEN, text);
const ID_ERR = "id 只能包含字母数字和 _ . : -, 最多 64 字";
const BATCH_FAIL = "这一行写入失败";
const NOT_SHARED = "这份数据没有共享给你";
const READ_ONLY = "只读共享, 不能改";

/**
 * 谁能碰 (账号, 插件, 集合): 主人与子号能读写自己账号下启用了的插件;
 * 插件 Agent 能读写本插件的集合, 读别的插件要清单里有 data:read:<插件>.<集合>。
 */
function target(c: ReqCtx, write: boolean): Target {
  const acct = acctOf(c.core, c.who);
  if (!acct) throw deny();
  const plugin = param(c, 0);
  const name = param(c, 1);
  const k = c.core.kernel;
  const row = k.get(plugin);
  if (!row || !k.isEnabled(acct, plugin)) throw new ApiFail(404, CODE_NOT_FOUND, `插件 ${plugin} 没有启用`);
  if (!(row.manifest.permissions ?? []).includes(PERM_DATA_OWN)) throw deny(`插件 ${plugin} 没有申请 ${PERM_DATA_OWN}`);
  const coll = (row.manifest.contributes?.collections ?? []).find((x) => x.id === name);
  if (!coll) throw new ApiFail(404, CODE_NOT_FOUND, `插件 ${plugin} 没有声明集合 ${name}`);
  const caller = pluginOfKey(c.core, c.who);
  if (caller && caller !== plugin) {
    const perms = k.get(caller)?.manifest.permissions ?? [];
    if (write || !perms.includes(`${PERM_READ_PREFIX}${plugin}.${name}`)) throw deny(`插件 ${caller} 不能${write ? "写" : "读"} ${plugin}.${name}`);
  }
  const keyed = !(c.who.owner || c.who.member);
  const hooks = c.core.l2a.pdataHooks(plugin);
  const owner = c.url.searchParams.get(QUERY_OWNER);
  if (owner && owner !== acct) {
    // 只有真人账号能读写共享给自己的; 插件没声明 pdata 共享规则的集合不能共享
    if (!hooks?.shareOf || personOf(c.core, c.who) !== acct) throw deny(NOT_SHARED);
    return { acct: owner, plugin, coll, scope: null, hooks, viewer: acct };
  }
  return { acct, plugin, coll, scope: keyed && hooks?.channelOf && !c.who.owner ? c.who.key.channels : null, ...(hooks ? { hooks } : {}) };
}

function itemId(c: ReqCtx): string {
  const id = param(c, 2);
  if (!PDATA_ID_RE.test(id)) throw new ApiFail(400, CODE_BAD_REQUEST, ID_ERR);
  return id;
}

// 集合声明之外, 插件自己的取值校验 (如待办: 旧接口读出来的才是合法的 TodoItem)
function bodyError(t: Target, id: string, body: unknown): string | null {
  return checkBody(t.coll, body) ?? t.hooks?.check?.(id, body) ?? null;
}

// 改了就推 pdata_sync; 主人账号的数据再交给插件 (如待办通知旧客户端); channels 是改动涉及的群
function touched(c: ReqCtx, t: Target, rev: number, channels: (string | undefined)[]): void {
  if (!rev) return;
  pushPData(c.core, t.acct, t.plugin, t.coll.id, rev);
  if (t.hooks?.touched && t.acct === c.core.users.ownerId()) t.hooks.touched(c.core, [...new Set(channels)].filter((x): x is string => !!x));
}
/** 共享访问 (#204): 不是代看别人的就恒为真; 否则这一行属于的资源要共享给调用者且角色够。 */
function can(c: ReqCtx, t: Target, body: unknown, want: ShareRole): boolean {
  if (!t.viewer) return true;
  const r = t.hooks?.shareOf?.(body);
  return !!r && shareAllows(c.core.shares.access(t.plugin, t.viewer, r.type, r.rid, t.acct), want);
}

// 代写别人共享的: 旧行与新内容都要在可写的共享里, 再过插件的附加规则; 返回错误文字
function sharedWrite(c: ReqCtx, t: Target, id: string, next?: unknown): string | null {
  const prev = c.core.pdata.get(t.acct, t.plugin, t.coll.id, id);
  const old = prev && !prev.deleted ? prev.body : undefined;
  if (old !== undefined && !can(c, t, old, "write")) return can(c, t, old, "read") ? READ_ONLY : NOT_SHARED;
  if (next !== undefined && !can(c, t, next, "write")) return can(c, t, next, "read") ? READ_ONLY : NOT_SHARED;
  if (old === undefined && next === undefined) return NOT_SHARED;
  return t.hooks?.shareWrite?.(c.core, t.acct, old ?? null, next ?? null) ?? null;
}

// 写之前的范围错误 (null 为可写): 代写共享的按共享判; 其余按群范围判
function scopeError(c: ReqCtx, t: Target, id: string, next?: unknown): string | null {
  if (t.viewer) return sharedWrite(c, t, id, next);
  return scoped(c, t, id, next) ? null : OUT_OF_SCOPE;
}

// 写之前: 新内容 (有的话) 与库里现有的行都要在范围内, 免得把别的群的待办改到本群或反过来
function scoped(c: ReqCtx, t: Target, id: string, next?: unknown): boolean {
  // 按群限制的集合, 主人与子号只能写进自己看得到的群 (如待办: 到点提醒会以系统身份发进这个群)
  if (next !== undefined && t.hooks?.channelOf && (c.who.owner || c.who.member) && !canRead(c.core, c.who, channelOf(t, next) ?? "")) return false;
  if (!t.scope) return true;
  if (next !== undefined && !inScope(t, next)) return false;
  const prev = c.core.pdata.get(t.acct, t.plugin, t.coll.id, id);
  return !prev || !!prev.deleted || inScope(t, prev.body);
}

// 服务端维护的字段由插件规范化 (如待办的 doneAt, gh, 周期推期); 没有规则的原样写
function fixBody(c: ReqCtx, t: Target, id: string, body: unknown): unknown {
  if (!t.hooks?.fix) return body;
  const prev = c.core.pdata.get(t.acct, t.plugin, t.coll.id, id);
  return t.hooks.fix(prev && !prev.deleted ? prev.body : null, body, id, { core: c.core, acct: t.acct, who: c.who });
}
// 行所在的群是否在 key 的白名单里; 不按群限制或不限范围时恒为真
const inScope = (t: Target, body: unknown): boolean => !t.scope || (t.scope as string[]).some((p) => globMatch(p, channelOf(t, body) ?? ""));
const OUT_OF_SCOPE = "只能读写本群的数据";
const scopeFail = (text: string) => new ApiFail(403, CODE_FORBIDDEN, text);
const channelOf = (t: Target, body: unknown) => t.hooks?.channelOf?.(body);

function list(c: ReqCtx): Response {
  const t = target(c, false);
  const since = Math.max(0, Number(c.url.searchParams.get("since") ?? 0) || 0);
  const limit = Number(c.url.searchParams.get("limit") ?? 0) || undefined;
  const page = c.core.pdata.list(t.acct, t.plugin, t.coll.id, since, limit);
  // 代看共享的: 不在共享里的行增量时当墓碑给 (只透露 id, 让成员删掉移出共享的那条), 全量时不给
  if (t.viewer) return json({ ...page, items: page.items.flatMap((i) => (!i.deleted && can(c, t, i.body, "read") ? [i] : since && !page.reset ? [{ id: i.id, ver: i.ver, rev: i.rev, updated: i.updated, deleted: true as const }] : [])) });
  // 墓碑没有 body, 照常给 (只透露 id); 其余按群过滤, rev 与 more 不变
  return json(t.scope ? { ...page, items: page.items.filter((i) => i.deleted || inScope(t, i.body)) } : page);
}

function getOne(c: ReqCtx): Response {
  const t = target(c, false);
  const item = c.core.pdata.get(t.acct, t.plugin, t.coll.id, itemId(c));
  const ok = item && (t.viewer ? !item.deleted && can(c, t, item.body, "read") : item.deleted || inScope(t, item.body));
  return ok ? json({ item }) : fail(404, "没有这一行", CODE_NOT_FOUND);
}

async function put(c: ReqCtx): Promise<Response> {
  const body = (await readJson(c.req)) as Partial<PDataPut> | undefined;
  const t = target(c, true);
  const id = itemId(c);
  if (!body || !Number.isInteger(body.ver) || (body.ver as number) < 0) return fail(400, "需要 { \"ver\": 读到的版本 (新建为 0), \"body\": {...} }");
  const err = bodyError(t, id, body.body);
  if (err) return fail(400, err);
  const se = scopeError(c, t, id, body.body);
  if (se) throw scopeFail(se);
  const r = c.core.pdata.put(t.acct, t.plugin, t.coll.id, id, body.ver as number, fixBody(c, t, id, body.body));
  if ("error" in r) return fail(400, r.error);
  if ("conflict" in r) return fail(409, "版本不对, 先重新读再改", CODE_CONFLICT, { current: r.conflict });
  // 内容没变时 ver 不动, 不推送
  if (r.ok.ver === (body.ver as number) + 1) touched(c, t, r.ok.rev, [channelOf(t, body.body)]);
  return json({ item: r.ok });
}

function remove(c: ReqCtx): Response {
  const t = target(c, true);
  const ver = Number(c.url.searchParams.get("ver"));
  if (!Number.isInteger(ver) || ver < 1) return fail(400, "删除需要 ?ver=读到的版本");
  const id = itemId(c);
  const se = scopeError(c, t, id);
  if (se) throw scopeFail(se);
  const was = channelOf(t, c.core.pdata.get(t.acct, t.plugin, t.coll.id, id)?.body);
  const r = c.core.pdata.remove(t.acct, t.plugin, t.coll.id, id, ver);
  if ("conflict" in r) return fail(409, "版本不对, 先重新读再删", CODE_CONFLICT, { current: r.conflict });
  if ("ok" in r && r.ok.ver === ver + 1) touched(c, t, r.ok.rev, [was]);
  return json({ item: "ok" in r ? r.ok : null });
}

// 批量写: 每行独立生效 (不是事务), 一次请求只推一次 pdata_sync
async function batch(c: ReqCtx): Promise<Response> {
  const body = (await readJson(c.req)) as Partial<PDataBatch> | undefined;
  const t = target(c, true);
  const rows = body?.items;
  if (!Array.isArray(rows) || !rows.length || rows.length > MAX_PDATA_BATCH) return fail(400, `需要 { "items": [{ "id", "ver", "body" 或 "deleted": true }] }, 一次 1 到 ${MAX_PDATA_BATCH} 行`);
  const out: PDataBatchResult = { items: [], rev: 0 };
  const channels: (string | undefined)[] = [];
  for (const row of rows) {
    const id = typeof row?.id === "string" ? row.id : "";
    const ver = row?.ver as number;
    const err = !PDATA_ID_RE.test(id) ? ID_ERR : !Number.isInteger(ver) || ver < 0 ? "ver 必须是读到的版本 (新建为 0)" : (row.deleted === true ? null : bodyError(t, id, row.body)) ?? scopeError(c, t, id, row.deleted === true ? undefined : row.body);
    if (err) {
      out.items.push({ id, error: err });
      continue;
    }
    const was = row.deleted === true ? channelOf(t, c.core.pdata.get(t.acct, t.plugin, t.coll.id, id)?.body) : undefined;
    let r;
    // 某一行抛错也只记在这一行, 前面写成的照常推送
    try {
      r = row.deleted === true ? c.core.pdata.remove(t.acct, t.plugin, t.coll.id, id, ver) : c.core.pdata.put(t.acct, t.plugin, t.coll.id, id, ver, fixBody(c, t, id, row.body));
    } catch (e) {
      // 内部错误不原样回给调用方, 细节进日志
      console.error(`pdata 批量写 ${t.plugin}/${t.coll.id}/${id} 出错:`, e);
      out.items.push({ id, error: e instanceof ApiFail ? e.message : BATCH_FAIL });
      continue;
    }
    if ("error" in r) out.items.push({ id, error: r.error });
    else if ("conflict" in r) out.items.push({ id, conflict: r.conflict });
    else {
      out.items.push({ id, item: r.ok });
      if (r.ok.ver !== ver + 1) continue;
      out.rev = Math.max(out.rev, r.ok.rev);
      channels.push(row.deleted === true ? was : channelOf(t, row.body));
    }
  }
  touched(c, t, out.rev, channels);
  return json(out);
}

export const PDATA_ROUTES: Route[] = [
  route(GET, PATH_PDATA_COLL, ROOM, list),
  route(POST, PATH_PDATA_COLL, ROOM, batch),
  route(GET, PATH_PDATA_ITEM, ROOM, getOne),
  route(PUT, PATH_PDATA_ITEM, ROOM, put),
  route(DELETE, PATH_PDATA_ITEM, ROOM, remove),
];
