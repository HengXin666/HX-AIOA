import { hxoaHomeDefault, isHxoaId, parseHxoaConn, parseHxoaLabel, parseHxoaMkdir, parseHxoaWs, parseHxoaWsPatch, type ViewReply, type ViewScalar } from "@hx-aioa/protocol";
import { ApiFail } from "../http";
import type { HxoaService } from "./service";
import { browseView } from "./view";

type Args = Record<string, ViewScalar>;
const bad = (msg: string) => new ApiFail(400, "bad_request", msg);
const gone = (msg: string) => new ApiFail(404, "not_found", msg);
const str = (a: Args, k: string) => (typeof a[k] === "string" ? (a[k] as string) : "");
const idArg = (a: Args, k: string) => {
  const v = str(a, k);
  if (!isHxoaId(v)) throw bad(`${k} 不对`);
  return v;
};
const ok = (r: string | object): object => {
  if (typeof r === "string") throw bad(r);
  return r;
};

async function browse(svc: HxoaService, conn: string, path: string): Promise<ViewReply> {
  const c = (await svc.list()).find((x) => x.id === conn);
  if (!c) throw gone("这台 hxoa 已经移除");
  return { view: browseView(c, await svc.browse(conn, path)) };
}

/** 界面动作 (#216): 参数一律经 protocol 的解析器校验, 只动 uid 这个账号自己的接入; 不回 view 时宿主重画整页。 */
export async function actHxoa(svc: HxoaService, call: string, a: Args): Promise<ViewReply | void> {
  switch (call) {
    case "refresh":
      return;
    case "addConn": {
      const c = await svc.add(ok(parseHxoaConn(a)) as Parameters<HxoaService["add"]>[0]);
      return { toast: `已接入 ${c.name}` };
    }
    case "watch": {
      const on = a.on === true;
      svc.setWatch(idArg(a, "conn"), on);
      return { toast: on ? "已开启关键节点与断线提醒" : "已关闭这台 hxoa 的提醒" };
    }
    case "dropConn":
      svc.remove(idArg(a, "conn"));
      return { toast: "已移除接入" };
    case "browse":
      return browse(svc, idArg(a, "conn"), str(a, "path"));
    case "mkdir": {
      const conn = idArg(a, "conn");
      const m = ok(parseHxoaMkdir(a)) as { parent: string; name: string };
      const r = await svc.mkdir(conn, m.parent, m.name);
      return browse(svc, conn, r.path);
    }
    case "addWs": {
      const input = ok(parseHxoaWs({ ...a, name: str(a, "name"), workers: a.workers === true, exec: a.exec !== false, homeLib: a.homeLib === true })) as Parameters<HxoaService["addWorkspace"]>[1];
      await svc.addWorkspace(idArg(a, "conn"), input);
      return { toast: `已添加${input.homeLib ? " home 库" : "工作区"} ${input.name || input.path}` };
    }
    case "patchWs": {
      const patch: Args = {};
      for (const k of ["workers", "exec", "home"]) if (a[k] !== undefined) patch[k] = a[k]!;
      await svc.patchWorkspace(idArg(a, "conn"), idArg(a, "ws"), ok(parseHxoaWsPatch(patch)) as Parameters<HxoaService["patchWorkspace"]>[2]);
      return { toast: "已保存" };
    }
    case "setLib": {
      await svc.patchWorkspace(idArg(a, "conn"), idArg(a, "ws"), { homeLib: a.on === true });
      return { toast: a.on === true ? "已登记为 home 库" : "已改回普通工作区" };
    }
    case "dropWs":
      await svc.deleteWorkspace(idArg(a, "conn"), idArg(a, "ws"));
      return { toast: "已移除工作区" };
    case "newHome": {
      const conn = idArg(a, "conn");
      const ws = idArg(a, "ws");
      const w = (await svc.state(conn)).workspaces.find((x) => x.id === ws);
      if (!w) throw gone("工作区不存在");
      const h = await svc.newHome(conn, ws, hxoaHomeDefault(w));
      return { toast: `已建 home 库 ${h.path}` };
    }
    case "addToken": {
      const label = parseHxoaLabel(a);
      if (!label) throw bad("身份名只能用字母数字 . _ -, 最长 32");
      const r = await svc.addToken(idArg(a, "conn"), idArg(a, "ws"), label);
      return { copy: r.prompt, toast: `已建令牌 ${r.token.label}, 连接提示已复制` };
    }
    case "prompt": {
      const r = await svc.prompt(idArg(a, "conn"), idArg(a, "tok"));
      return { copy: r.prompt, toast: "连接提示已复制" };
    }
    case "merge": {
      const r = await svc.merge(idArg(a, "conn"), idArg(a, "tok"));
      return { toast: r.output.trim().split("\n").slice(-1)[0] || "已合入" };
    }
    case "dropToken":
      await svc.deleteToken(idArg(a, "conn"), idArg(a, "tok"));
      return { toast: "已删除令牌" };
    default:
      throw bad(`不认识的动作 ${call}`);
  }
}
