import assert from "node:assert/strict";
import { PATH_CTX_WORKSPACES, type AgentWsList, type CtxGrantIssued, type Project } from "@hx-aioa/protocol";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { handleCtx } from "../src/ctx/route";
import { CtxService } from "../src/ctx/service";
import { ApiFail } from "../src/http";
import { MAPPING_ROUTES } from "../src/hxoa/mapping-api";
import { HxoaHub } from "../src/hxoa/plugin";
import { hxoaHost } from "./hxoa-aspects";
import { BASE as HUB, OWNER_UID, call, chatCore, memberWho } from "./chat-core";

// #749 单测共用: 两台假 hxoad (本机, VPS), 项目 j:a 下的群 G1, 映射与外接令牌
export const env = { TOKEN_SECRET: "s3cret" } as never;
export const ADMIN = "hxadm_abcdefgh12345678";
export const LOCAL = "https://l.example";
export const VPS = "https://v.example";
export const WS = "w:team";
export const G1 = "1001";
export const AIOA = { name: "HX-AIOA", remotes: [{ name: "origin", url: "https://github.com/HengXin666/HX-AIOA.git" }] };

export type FakeWs = { id: string; name: string; path: string; remotes?: unknown };
/** 两台假 hxoad (按地址分): down 的连不上; 建连接令牌回一次密钥; withRemotes 为假时模拟老版本不返回 remotes; online 里的令牌在 state 里标在线。 */
export function fakeHosts(spaces: Record<string, FakeWs[]>) {
  const live = new Map<string, { host: string; secret: string; ws: string; temp?: boolean }>();
  const f = { down: new Set<string>(), hang: new Set<string>(), stateFail: new Set<string>(), slow: new Set<string>(), slowMs: 80, online: new Set<string>(), dirs: new Set<string>(), gitDirs: new Set<string>(), execs: [] as { host: string; ws: string; cmd: string; secret: string }[], execCode: 0, commits: new Map<string, number>(), disk: new Map<string, string>(), helloStale: false, patched: [] as { ws: string; workers?: boolean }[], n: 0, live, withRemotes: true, onMint: null as null | (() => Promise<void>) };
  const net = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const u = new URL(String(input));
    const host = u.origin;
    if (f.down.has(host)) throw new TypeError("fetch failed");
    // #1660 推送心跳在但 hxoad 不回话 (隧道挂住): 除读状态外的请求一直挂着, 直到调用方的超时掐断
    if (f.hang.has(host) && !u.pathname.endsWith("/state")) {
      await new Promise((_ok, no) => init?.signal?.addEventListener("abort", () => no(init.signal!.reason)));
    }
    // #1212 开通建库: 临时连接令牌经 /v1/exec 在工作区根跑命令
    // hxoad 缓存 git remote, 只在 Agent hello 时重读 (hxoa internal/server/remotes.go): exec 改的是 disk, hello 才进状态
    if (u.pathname === "/v1/hello") {
      const who = [...live.values()].find((v) => v.host === host && `Bearer ${v.secret}` === new Headers(init?.headers).get("Authorization"));
      const w = who && (spaces[host] ?? []).find((x) => x.id === who.ws);
      if (w && f.disk.has(w.id) && !f.helloStale) w.remotes = [{ name: "origin", url: f.disk.get(w.id)! }];
      return Response.json({ ok: true });
    }
    if (u.pathname === "/v1/exec") {
      const who = [...live.values()].find((v) => v.host === host && `Bearer ${v.secret}` === new Headers(init?.headers).get("Authorization"));
      if (!who) return Response.json({ ok: false, error: "令牌无效" }, { status: 401 });
      const cmd0 = String((JSON.parse(String(init?.body ?? "{}")) as { cmd?: string }).cmd);
      f.execs.push({ host, ws: who.ws, secret: who.secret, cmd: cmd0 });
      const w0 = (spaces[host] ?? []).find((w) => w.id === who.ws);
      const before = (w0 && f.disk.get(w0.id)) || ((w0?.remotes as { url: string }[] | undefined)?.[0]?.url ?? "");
      // 改 origin 的守卫: 不是开通记下的只改提交不超过 1 个的 (commits 里记的是那个工作区的提交数)
      if (cmd0.includes("rev-list --count") && (f.commits.get(who.ws) ?? 1) > 1) return Response.json({ ok: true, code: 3, stdout: "", stderr: `它有 ${f.commits.get(who.ws)} 个提交, 不是开通建的空仓库, 不改 origin` });
      const url = /set-url origin '([^']+)'/.exec(cmd0)?.[1];
      if (w0 && url && f.execCode === 0) f.disk.set(w0.id, url);
      return Response.json({ ok: true, code: f.execCode, stdout: cmd0.startsWith("old=") ? `${before}\n` : "", stderr: f.execCode ? "fatal: 建库失败" : "" });
    }
    if (new Headers(init?.headers).get("Authorization") !== `Bearer ${ADMIN}`) return Response.json({ ok: false, error: "管理令牌无效" }, { status: 401 });
    const k = `${init?.method ?? "GET"} ${u.pathname.replace("/v1/admin", "")}`;
    if (k === "GET /hello") return Response.json({ ok: true, server: "hxoad/2.28.0", admin: "aioa", public_url: host });
    const ws = (spaces[host] ?? []).map((w) => ({ ...w, ...(f.withRemotes ? {} : { remotes: undefined }), workers: true, exec: true, git: true, online: 0, tokens: [...live].filter(([, v]) => v.host === host && v.ws === w.id).map(([id, v]) => ({ id, label: "x", online: f.online.has(id), ops: 0, ...(v.temp ? { temp: true } : {}) })) }));
    // #1260: 大仓 worker 多时 hxoad 的 state 要十几秒; 这里慢 80 ms, 单测把等待改成 20 ms
    if (k === "GET /state" && f.slow.has(host)) await new Promise((ok) => setTimeout(ok, f.slowMs));
    if (k === "GET /state" && f.stateFail.has(host)) return Response.json({ ok: false, error: "忙" }, { status: 500 });
    if (k === "GET /state") return Response.json({ ok: true, server: "hxoad/2.28.0", public_url: host, workspaces: ws });
    const mint = /^POST \/workspaces\/(\w+)\/tokens$/.exec(k);
    if (mint) {
      await f.onMint?.();
      const id = `t${++f.n}`;
      const secret = `hx_conn_${id}_0123456789`;
      const body = JSON.parse(String(init?.body ?? "{}")) as { temp?: boolean };
      live.set(id, { host, secret, ws: mint[1]!, ...(body.temp ? { temp: true } : {}) });
      return Response.json({ ok: true, token: { id, label: "x", secret }, prompt: `hxoa --base ${host} --login ${secret}` });
    }
    const pr = /^GET \/tokens\/(\w+)\/prompt$/.exec(k);
    if (pr) return Response.json({ ok: true, prompt: `在容器副本里干活\nhxoa --base ${host} --login ${live.get(pr[1]!)?.secret}` });
    // hxoa#87: 补标临时连接
    const patch = /^PATCH \/tokens\/(\w+)$/.exec(k);
    if (patch) {
      const v = live.get(patch[1]!);
      if (!v) return Response.json({ ok: false, error: "令牌不存在" }, { status: 404 });
      Object.assign(v, JSON.parse(String(init?.body ?? "{}")) as { temp?: boolean });
      return Response.json({ ok: true });
    }
    const del = /^DELETE \/tokens\/(\w+)$/.exec(k);
    if (del) return live.delete(del[1]!) ? Response.json({ ok: true }) : Response.json({ ok: false, error: "没有这个令牌" }, { status: 404 });
    // #1212 同名重跑: 看同级已有的目录是不是 git 仓库 (gitDirs 里的是)
    if (k === "GET /browse") {
      const path = u.searchParams.get("path") ?? "";
      return Response.json({ ok: true, path, parent: path.replace(/\/[^/]*$/, ""), dirs: [], git: f.gitDirs.has(path) });
    }
    // #1212 开通工作区: 建目录 (dirs 里已有的回 "已经有叫") 与登记工作区
    if (k === "POST /mkdir") {
      const b = JSON.parse(String(init?.body ?? "{}")) as { parent: string; name: string };
      const path = `${b.parent.replace(/\/$/, "")}/${b.name}`;
      if (f.dirs.has(path) || (spaces[host] ?? []).some((w) => w.path === path)) return Response.json({ ok: false, error: `已经有叫 ${b.name} 的文件夹` }, { status: 409 });
      f.dirs.add(path);
      return Response.json({ ok: true, path });
    }
    if (k === "POST /workspaces") {
      const b = JSON.parse(String(init?.body ?? "{}")) as { name: string; path: string };
      const id = `n${++f.n}`;
      (spaces[host] ??= []).push({ id, name: b.name, path: b.path });
      return Response.json({ ok: true, workspace: { id } });
    }
    const wsOne = /^(PATCH|DELETE) \/workspaces\/(\w+)$/.exec(k);
    if (wsOne) {
      const list = spaces[host] ?? [];
      if (wsOne[1] === "DELETE") spaces[host] = list.filter((w) => w.id !== wsOne[2]);
      else f.patched.push({ ws: wsOne[2]!, ...(JSON.parse(String(init?.body ?? "{}")) as { workers?: boolean }) });
      return Response.json({ ok: true });
    }
    return Response.json({ ok: false, error: "not found" }, { status: 404 });
  };
  return { f, net: net as typeof fetch };
}

export const proj = (id: string): Project => ({ id, workspace: WS, name: id, access: "invite", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });

export async function setup(spaces: Record<string, FakeWs[]>, binds: { host: string; ws: string }[]) {
  const t = chatCore(["u_pa", "u_in"]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const { f, net } = fakeHosts(spaces);
  const hub = new HxoaHub(env, t.sql, OWNER_UID, net);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, l2a: hxoaHost(hub, () => t.core) });
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of ["u_pa", "u_in"]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj("j:a"));
  t.projects.joinProject("j:a", "u_pa", "admin");
  t.projects.joinProject("j:a", "u_in", "member");
  t.projects.place(G1, "j:a", 0);
  const conn: Record<string, string> = {};
  for (const [name, base] of [["本机", LOCAL], ["VPS", VPS]] as const) conn[base] = (await hub.of("u_pa").add({ name, base, token: ADMIN })).id;
  const req = (uid: string, routes: typeof CTX_GRANT_ROUTES, method: string, path: string, body?: unknown) =>
    call(t.core, routes, memberWho(uid), method, `/api/v1${path}`, body).catch((e: unknown) => {
      if (e instanceof ApiFail) return { status: e.status, etag: null, body: { error: e.message } as Record<string, unknown> };
      throw e;
    });
  const bind = async (list: { host: string; ws: string }[]) => assert.equal((await req("u_pa", MAPPING_ROUTES, "PUT", "/mappings/j%3Aa", { binds: list.map((b) => ({ conn: conn[b.host], ws: b.ws })) })).status, 200);
  await bind(binds);
  // #1383: 默认由机器主人本人颁发 (直授记在本人名下才给登录); 测别人颁发时传 uid
  const issue = async (body: Record<string, unknown> = {}, uid = "u_pa") => (await req(uid, CTX_GRANT_ROUTES, "POST", "/ctx-grants", { kind: "cloud-user", product: "muse", scope: { kind: "room", channel: G1 }, perms: ["read", "listen", "send"], workspace: true, ...body })).body as unknown as CtxGrantIssued;
  const list = async (token: string, q = "") => {
    const url = new URL(HUB + PATH_CTX_WORKSPACES + q);
    const res = await handleCtx(t.core, new Request(url, { headers: { Authorization: `Bearer ${token}` } }), url);
    return { status: res.status, body: (await res.json()) as AgentWsList };
  };
  /** #1316: 登录只给直授的项; 测映射之外的机制时把映射现有的绑定原样直授给这把外接令牌 (同接入同工作区, 和映射去重成一项)。 */
  const directAll = (grant: string) => {
    const m = hub.mappings.all()[0] ?? null;
    hub.grantWs.set(grant, "u_pa", (m?.binds ?? []).map((b) => ({ key: b.key ?? `local:${b.conn}/${b.ws}`, conn: b.conn, ws: b.ws, name: b.name ?? b.ws, host: b.host ?? b.conn, path: b.path ?? "" })));
  };
  return { ...t, hub, f, net, conn, req, bind, issue, list, directAll };
}

export const SPACES = {
  [LOCAL]: [
    { id: "a1", path: "/home/hx/HX-AIOA", ...AIOA },
    { id: "a2", name: "HX-Home", path: "/home/hx/HX-Home", remotes: ["git@github.com:HengXin666/HX-Home.git"] },
  ],
  [VPS]: [
    { id: "b1", name: "aioa", path: "/root/ws/HX-AIOA", remotes: { origin: "git@github.com:hengxin666/hx-aioa.git" } },
    { id: "b9", name: "别的仓", path: "/root/ws/other", remotes: ["https://github.com/x/other"] },
  ],
};
export const BINDS = [
  { host: LOCAL, ws: "a1" },
  { host: LOCAL, ws: "a2" },
];