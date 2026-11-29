import { API_V1, PATH_PLUGIN_COMMAND } from "@hx-aioa/protocol";
import { CODE_FORBIDDEN, CODE_NOT_FOUND, POST } from "../constants";
import { allowed, type ReqCtx, ROOM, type Route, route } from "../core";
import { fail } from "../http";
import { acct, effective, pluginParam } from "./allow-common";
import { PDATA_ROUTES } from "./api-pdata";

const JSON_TYPE = "application/json";

// 插件 id 拼进 pdata 路径时的前缀: /api/v1/pdata/<插件>/
const pdataOf = (id: string) => `${API_V1}/pdata/${encodeURIComponent(id)}/`;

/**
 * commands 的 run.api (#176): 客户端不直接带凭证调任意接口, 而是请服务端代理;
 * 只放行这个插件自己的接口 (服务端插件登记的路由, 或它自己的 pdata), 免得一个静态插件借主人的手去调安装, 授权这类接口。
 */
async function runCommand(c: ReqCtx): Promise<Response> {
  const uid = acct(c);
  const id = pluginParam(c);
  const cid = decodeURIComponent(c.params[1] ?? "");
  const cmd = effective(c, uid, "commands").find((e) => e.plugin === id && e.id === cid);
  const api = cmd?.run && "api" in cmd.run ? cmd.run.api : null;
  if (!api) return fail(404, "没有这条命令, 或插件没启用", CODE_NOT_FOUND);
  const url = new URL(api, c.url);
  const own = [...c.core.l2a.routesOf(id), ...(url.pathname.startsWith(pdataOf(id)) ? PDATA_ROUTES : [])];
  for (const r of own) {
    const m = r.method === POST ? r.re.exec(url.pathname) : null;
    if (!m) continue;
    if (!allowed(c.who, r.need)) return fail(403, "没有权限执行这条命令", CODE_FORBIDDEN);
    const req = new Request(url, { method: POST, body: "{}", headers: { "content-type": JSON_TYPE } });
    return r.handler({ req, url, params: m.slice(1), who: c.who, core: c.core });
  }
  return fail(403, `命令只能调用插件 ${id} 自己的接口`, CODE_FORBIDDEN);
}

export const COMMAND_ROUTES: Route[] = [route(POST, PATH_PLUGIN_COMMAND, ROOM, runCommand)];
