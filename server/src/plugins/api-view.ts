import { PATH_PLUGIN_VIEW, VIEWS_POINT, checkPluginView, checkViewAct, type PluginView, type ViewActBody, type ViewReply } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_NOT_FOUND, GET, POST } from "../constants";
import { ROOM, type ReqCtx, type Route, route } from "../core";
import { ApiFail, json, pathParam, readJson } from "../http";
import { acct, effective, pluginParam } from "./allow-common";

const CODE_BAD_VIEW = "bad_view";

/** 这个账号启用了插件且清单声明了这个界面, 部署里也有它的代码; 否则 404。 */
function target(c: ReqCtx): { uid: string; id: string; view: string } {
  const uid = acct(c);
  const id = pluginParam(c);
  const view = pathParam(c.params, 1);
  const declared = effective(c, uid, VIEWS_POINT).some((e) => e.plugin === id && e.id === view);
  if (!declared || !c.core.l2a.hasView(id, view)) throw new ApiFail(404, CODE_NOT_FOUND, "没有这个界面, 或插件没启用");
  return { uid, id, view };
}

/** 插件写错的界面不下发, 直接把错误报出来, 免得两端各自猜着画。 */
function checked(id: string, v: PluginView): PluginView {
  const errs = checkPluginView(v);
  if (errs.length) throw new ApiFail(500, CODE_BAD_VIEW, `插件 ${id} 给的界面不合法: ${errs.slice(0, 3).join("; ")}`);
  return v;
}

async function getView(c: ReqCtx): Promise<Response> {
  const t = target(c);
  return json(checked(t.id, await c.core.l2a.view(t.id, t.view, t.uid)));
}

async function act(c: ReqCtx): Promise<Response> {
  const t = target(c);
  const body = (await readJson(c.req).catch(() => null)) as ViewActBody | null;
  const err = checkViewAct(body);
  if (err) throw new ApiFail(400, CODE_BAD_REQUEST, err);
  const r = await c.core.l2a.act(t.id, t.view, t.uid, body!.call, { ...(body!.form ?? {}), ...(body!.args ?? {}) });
  return json({ ...r, ...(r.view ? { view: checked(t.id, r.view) } : {}) } satisfies ViewReply);
}

export const VIEW_ROUTES: Route[] = [route(GET, PATH_PLUGIN_VIEW, ROOM, getView), route(POST, PATH_PLUGIN_VIEW, ROOM, act)];
