import { HXOA_KIND_ADMIN, hxoaHomeDefault, hxoaParentDir, hxoaPlaceholders, hxoaSplit, isHxoaId, parseHxoaConn, parseHxoaLabel, parseHxoaMkdir, parseHxoaWs, parseHxoaWsPatch, type ViewReply, type ViewScalar } from "@hx-aioa/protocol";
import { ApiFail } from "../http";
import type { HxoaService } from "./service";
import { browseView, reachFailView } from "./view";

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

// Agent 的 lane id 是 "令牌id:子名", 只拿来比对, 不拼进任何路径
const LANE_MAX = 200;
const laneArg = (a: Args) => {
  const v = str(a, "lane");
  if (!v || v.length > LANE_MAX) throw bad("lane 不对");
  return v;
};

/** 复制连接提示前先从公网探一次: 通了就复制并报用时, 不通换成一屏红色提示, 由用户决定 "仍然复制"。 */
async function copyChecked(svc: HxoaService, conn: string, tok: string, r: { prompt: string; url?: string }, done: string, made?: string): Promise<ViewReply> {
  const chk = await svc.probe(conn, r.url);
  if (chk.ok) return { copy: r.prompt, toast: `公网已验证可达 (${chk.ms} ms), ${done}` };
  const name = svc.conns().find((c) => c.id === conn)?.name ?? "hxoa";
  return { view: reachFailView(name, chk, { conn, tok }, made) };
}

/** 标为已看: 取这台 hxoa 现在的活动, 记下这些 Agent 的计数, 失败一并算看过。 */
async function markSeen(svc: HxoaService, conn: string, lane?: string): Promise<void> {
  const act = await svc.activity(conn);
  await svc.markSeen(conn, lane ? act.agents.filter((x) => x.id === lane) : act.agents, Date.parse(act.now), true, !lane);
}

async function browse(svc: HxoaService, conn: string, path: string): Promise<ViewReply> {
  const c = (await svc.list()).find((x) => x.id === conn);
  if (!c) throw gone("这台 hxoa 已经移除");
  return { view: browseView(c, await svc.browse(conn, path)) };
}

const KEY_MAX = 300;
const keyArg = (a: Args) => {
  const v = str(a, "key");
  if (!v || v.length > KEY_MAX) throw bad("key 不对");
  return v;
};

/**
 * 占位同步到这台 (hxoa#87): 占位从现在读到的各台状态重新算, 不信界面传来的远端与目录;
 * 放在这台第一个项目工作区的同级目录 (没有项目工作区时不猜目录, 让人先加一个)。
 */
async function materialize(svc: HxoaService, conn: string, key: string): Promise<ViewReply> {
  const conns = svc.conns().filter((c) => c.kind === HXOA_KIND_ADMIN);
  const machines = await Promise.all(conns.map(async (c) => ({ id: c.id, name: c.name, state: await svc.state(c.id).catch(() => null) })));
  const p = hxoaPlaceholders(machines, svc.nomap()).get(conn)?.find((x) => x.key === key);
  if (!p) throw gone("这个占位已经不在了 (同步过, 禁止映射了, 或来源那台离线), 刷新看看");
  const anchor = hxoaSplit(machines.find((m) => m.id === conn)!.state!.workspaces).projects[0];
  if (!anchor) throw bad("这台还没有代码位置, 不知道放在哪个目录; 先 添加代码位置 一个");
  const r = await svc.materialize(conn, { parent: hxoaParentDir(anchor.path), dir: p.dir, name: p.name, remote: p.remote, workers: p.workers });
  return { toast: `已同步 ${p.name} 到 ${r.path} (按需取文件)` };
}

/** 界面动作 (#216): 参数一律经 protocol 的解析器校验, 只动 uid 这个账号自己的接入; 不回 view 时宿主重画整页。 */
// actHxoa 的 switch 接的全部动作, 两个 hxoa 界面都声明它 (#2272)
export const HXOA_CALLS = ["refresh", "addConn", "watch", "dropConn", "browse", "mkdir", "addWs", "patchWs", "setLib", "nomap", "materialize", "dropWs", "newHome", "addToken", "prompt", "promptAnyway", "seen", "seenAll", "merge", "dropToken"] as const;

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
      return { toast: `已添加${input.homeLib ? " home 库" : "代码位置"} ${input.name || input.path}` };
    }
    case "patchWs": {
      const patch: Args = {};
      for (const k of ["workers", "exec", "home"]) if (a[k] !== undefined) patch[k] = a[k]!;
      await svc.patchWorkspace(idArg(a, "conn"), idArg(a, "ws"), ok(parseHxoaWsPatch(patch)) as Parameters<HxoaService["patchWorkspace"]>[2]);
      return { toast: "已保存" };
    }
    case "setLib": {
      await svc.patchWorkspace(idArg(a, "conn"), idArg(a, "ws"), { homeLib: a.on === true });
      return { toast: a.on === true ? "已登记为 home 库" : "已改回普通代码位置" };
    }
    case "nomap": {
      const on = a.on === true;
      svc.setNomap(keyArg(a), on);
      return { toast: on ? "已禁止映射, 别的机器不再出它的占位" : "已允许映射" };
    }
    case "materialize":
      return materialize(svc, idArg(a, "conn"), keyArg(a));
    case "dropWs":
      await svc.deleteWorkspace(idArg(a, "conn"), idArg(a, "ws"));
      return { toast: "已移除代码位置" };
    case "newHome": {
      const conn = idArg(a, "conn");
      const ws = idArg(a, "ws");
      const w = (await svc.state(conn)).workspaces.find((x) => x.id === ws);
      if (!w) throw gone("代码位置不存在");
      const h = await svc.newHome(conn, ws, hxoaHomeDefault(w));
      return { toast: `已建 home 库 ${h.path}` };
    }
    case "addToken": {
      const label = parseHxoaLabel(a);
      if (!label) throw bad("身份名只能用字母数字 . _ -, 最长 32");
      const r = await svc.addToken(idArg(a, "conn"), idArg(a, "ws"), label);
      return copyChecked(svc, idArg(a, "conn"), r.token.id, r, `已建令牌 ${r.token.label}, 连接提示已复制`, r.token.label);
    }
    case "prompt": {
      const conn = idArg(a, "conn");
      const tok = idArg(a, "tok");
      return copyChecked(svc, conn, tok, await svc.prompt(conn, tok), "连接提示已复制");
    }
    case "promptAnyway": {
      const r = await svc.prompt(idArg(a, "conn"), idArg(a, "tok"));
      return { copy: r.prompt, toast: "已复制, 但公网现在不通, AI 暂时连不进来" };
    }
    case "seen":
      await markSeen(svc, idArg(a, "conn"), laneArg(a));
      return { toast: "已标为已看" };
    case "seenAll": {
      const conns = svc.conns().filter((c) => c.kind === HXOA_KIND_ADMIN);
      // 连不上的那台跳过, 不挡别的
      await Promise.all(conns.map((c) => markSeen(svc, c.id).catch(() => undefined)));
      return { toast: "已全部标为已看" };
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
