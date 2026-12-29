import { MOUNTS_POINT, PATH_PLUGIN_VIEW, PATH_PLUGIN_VIEW_FETCHED, QUERY_SLOT, QUERY_VIEW_FEATS, QUERY_VIEW_NET, QUERY_VIEW_PATCH, VIEW_NET_ON, VIEW_PATCH_ON, downgradeReply, downgradeView, parseViewFeats, parseViewFetched, QUERY_SLOT_CTX, VIEWS_POINT, checkPluginView, checkSlotView, checkViewAct, checkViewPatch, isSlotId, lintPluginView, slotCtx, type PluginView, type ViewActBody, type ViewReply } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_NOT_FOUND, GET, POST } from "../constants";
import { ROOM, type ReqCtx, type Route, route } from "../core";
import { baseOf } from "../api-chats";
import { ApiFail, bodyHash, etagged, json, pathParam, readJson } from "../http";
import { acct, effective, pluginParam } from "./allow-common";
import type { ViewAt, ViewClient } from "./sdk/types";
import { noteView } from "./view-diag";

const CODE_BAD_VIEW = "bad_view";
const MAX_CTX_JSON = 1000;

/** 这个账号启用了插件且清单声明了这个界面, 部署里也有它的代码; 否则 404。 */
function target(c: ReqCtx): { uid: string; id: string; view: string; at?: ViewAt } {
  const uid = acct(c);
  const id = pluginParam(c);
  const view = pathParam(c.params, 1);
  const declared = effective(c, uid, VIEWS_POINT).some((e) => e.plugin === id && e.id === view);
  if (!declared || !c.core.l2a.hasView(id, view)) throw new ApiFail(404, CODE_NOT_FOUND, "没有这个界面, 或插件没启用");
  const at = atOf(c);
  // 经插槽打开: 这个界面确实挂在这个插槽上才认, 不让客户端拿任意插槽与上下文去调 (#214)
  if (at.at && !effective(c, uid, MOUNTS_POINT).some((m) => m.plugin === id && m.view === view && m.slot === at.at!.slot)) throw new ApiFail(404, CODE_NOT_FOUND, "这个界面没有挂在这个插槽上");
  return { uid, id, view, ...at };
}

// ?slot=app.page&ctx={"path":"x"} (#214): 经插槽打开时带上, 插件按位置画, 宿主按插槽子集校验
function atOf(c: ReqCtx): { at?: ViewAt } {
  const slot = c.url.searchParams.get(QUERY_SLOT);
  if (!isSlotId(slot)) return {};
  const raw = c.url.searchParams.get(QUERY_SLOT_CTX);
  let ctx: Record<string, unknown> = {};
  try {
    const v = raw && raw.length <= MAX_CTX_JSON ? (JSON.parse(raw) as unknown) : {};
    if (typeof v === "object" && v !== null && !Array.isArray(v)) ctx = v as Record<string, unknown>;
  } catch {
    ctx = {};
  }
  return { at: { slot, ctx: slotCtx(slot, ctx) } };
}

/** 插件写错的界面不下发, 直接把错误报出来, 免得两端各自猜着画; 写法告警记进诊断 (#214)。 */
function checked(t: { uid: string; id: string; view: string; at?: ViewAt }, v: PluginView): PluginView {
  const errs = [...checkPluginView(v), ...(t.at && !checkPluginView(v).length ? checkSlotView(t.at.slot, v) : [])];
  noteView(t.uid, t.id, t.view, errs, errs.length ? [] : lintPluginView(v));
  if (errs.length) throw new ApiFail(500, CODE_BAD_VIEW, `插件 ${t.id} 给的界面不合法: ${errs.slice(0, 3).join("; ")}`);
  return v;
}

/** 动作回包: 新界面整份校验, patch 逐个节点校验 (宿主按 key 原地换上)。 */
function replied(t: { uid: string; id: string; view: string; at?: ViewAt }, r: ViewReply): ViewReply {
  const errs = r.patch && !r.view ? checkViewPatch(r.patch) : [];
  if (errs.length) noteView(t.uid, t.id, t.view, errs, []);
  if (errs.length) throw new ApiFail(500, CODE_BAD_VIEW, `插件 ${t.id} 给的局部替换不合法: ${errs.slice(0, 3).join("; ")}`);
  return { ...r, ...(r.view ? { view: checked(t, r.view), patch: undefined } : {}) };
}

// ?net=1 (#1097): 客户端会按界面的 fetch 用用户自己的网络去取
// ?patch=1 (#2283): 客户端认得回包的 patch, 不带就回整份界面
const clientOf = (c: ReqCtx): ViewClient => ({ net: c.url.searchParams.get(QUERY_VIEW_NET) === VIEW_NET_ON, patch: c.url.searchParams.get(QUERY_VIEW_PATCH) === VIEW_PATCH_ON, base: baseOf(c.url) });

// ?vf= (#2351): 客户端画得了的新节点; 没列的由宿主降级成老节点再下发
const featsOf = (c: ReqCtx) => parseViewFeats(c.url.searchParams.get(QUERY_VIEW_FEATS));

// 带 ETag (#2351 u3): 客户端先画本机缓存再校对, 没变回 304 省回包; 界面仍要现算 (插件数据没有统一版本号)
async function getView(c: ReqCtx): Promise<Response> {
  const t = target(c);
  const v = downgradeView(checked(t, await c.core.l2a.view(t.id, t.view, t.uid, t.at, clientOf(c))), featsOf(c));
  return etagged(c.req, bodyHash(JSON.stringify(v)), () => v);
}

/** 客户端交回 fetch 的回包, 插件入库后回重画的界面。 */
async function fetched(c: ReqCtx): Promise<Response> {
  const t = target(c);
  const got = parseViewFetched(await readJson(c.req).catch(() => null));
  if (!got) throw new ApiFail(400, CODE_BAD_REQUEST, "要有 key, ok, status, body");
  const r = await c.core.l2a.fetched(t.id, t.view, t.uid, got, clientOf(c));
  return json(downgradeReply({ ...r, ...(r.view ? { view: checked(t, r.view) } : {}) } satisfies ViewReply, featsOf(c)));
}

async function act(c: ReqCtx): Promise<Response> {
  const t = target(c);
  const body = (await readJson(c.req).catch(() => null)) as ViewActBody | null;
  const err = checkViewAct(body);
  if (err) throw new ApiFail(400, CODE_BAD_REQUEST, err);
  const r = await c.core.l2a.act(t.id, t.view, t.uid, body!.call, { ...(body!.form ?? {}), ...(body!.args ?? {}) }, t.at, clientOf(c));
  return json(downgradeReply(replied(t, r), featsOf(c)));
}

export const VIEW_ROUTES: Route[] = [route(GET, PATH_PLUGIN_VIEW, ROOM, getView), route(POST, PATH_PLUGIN_VIEW, ROOM, act), route(POST, PATH_PLUGIN_VIEW_FETCHED, ROOM, fetched)];
