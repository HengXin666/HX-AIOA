import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatMeta, Project } from "@hx-aioa/protocol";
import type { Principal } from "../src/core";
import { ApiFail } from "../src/http";
import { MAPPING_ROUTES } from "../src/hxoa/mapping-api";
import { HxoaHub } from "../src/hxoa/plugin";
import { backfillRepos } from "../src/hxoa/repo";
import { effectiveRepoUrl, refreshChatRepo } from "../src/repo/points";
import { call, chatCore, memberWho, OWNER_UID } from "./chat-core";
import { hxoaHost } from "./hxoa-aspects";

// #845: 映射到 hxoa 工作区的群继承它的 GitHub 仓库, 落成只读 repoInherit, 映射与位置变了时重算
const env = { TOKEN_SECRET: "s3cret" } as never;
const ADMIN = "hxadm_abcdefgh12345678";
const BASE = "https://h.example";
const URL_AIOA = "https://github.com/HengXin666/HX-AIOA";
const URL_UI = "https://github.com/lolioa/HX-UI";

function fakeHxoad() {
  const workspaces = [
    { id: "a1b2", name: "HX-AIOA", path: "/x/HX-AIOA", workers: true, exec: true, git: true, online: 0, tokens: [], remotes: [{ name: "upstream", url: "https://github.com/other/fork.git" }, { name: "origin", url: "git@github.com:HengXin666/HX-AIOA.git" }] },
    { id: "c3d4", name: "HX-UI", path: "/x/HX-UI", workers: true, exec: true, git: true, online: 0, tokens: [], remotes: { origin: "https://user:tok@github.com/lolioa/HX-UI.git" } },
    { id: "e5f6", name: "self", path: "/x/self", workers: true, exec: true, git: true, online: 0, tokens: [], remotes: [{ name: "origin", url: "git@gitea.me:a/b.git" }] },
  ];
  const net = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const u = new URL(String(input));
    if (new Headers(init?.headers).get("Authorization") !== `Bearer ${ADMIN}`) return Response.json({ ok: false }, { status: 401 });
    const k = `${init?.method ?? "GET"} ${u.pathname.replace("/v1/admin", "")}`;
    if (k === "GET /hello") return Response.json({ ok: true, server: "hxoad/2.14.5", admin: "aioa", public_url: BASE });
    if (k === "GET /state") return Response.json({ ok: true, server: "hxoad/2.14.5", public_url: BASE, workspaces });
    return Response.json({ ok: true });
  };
  return net as typeof fetch;
}

async function setup() {
  const t = chatCore(["u_pa"]);
  const hub = new HxoaHub(env, t.sql, OWNER_UID, fakeHxoad());
  Object.assign(t.core, { ctx: { store: { grant: () => null } }, l2a: hxoaHost(hub, () => t.core) });
  t.projects.ensureWorkspace({ id: "w:team", name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  t.projects.joinWorkspace("w:team", "u_pa", "member");
  t.projects.ensureProject({ id: "j:a", workspace: "w:team", name: "a", access: "invite", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 } satisfies Project);
  t.projects.joinProject("j:a", "u_pa", "admin");
  const dom = t.projects.createDomain({ id: "dev", project: "j:a", name: "开发" });
  t.projects.setPlace({ channel: "1001", project: "j:a", domain: dom.id, ord: 0 });
  t.projects.place("1002", "j:a", 1);
  t.chats.patchChat("1001", { title: "群一" });
  t.chats.patchChat("1002", { title: "群二" });
  t.chats.patchChat("1003", { title: "群三" });
  const conn = (await hub.of("u_pa").add({ name: "本机", base: BASE, token: ADMIN })).id;
  const who: Principal = memberWho("u_pa");
  const req = async (method: string, scope: string, body?: unknown) => {
    try {
      return await call(t.core, MAPPING_ROUTES, who, method, `/api/v1/mappings/${encodeURIComponent(scope)}`, body);
    } catch (e) {
      if (e instanceof ApiFail) return { status: e.status, body: { error: e.message } };
      throw e;
    }
  };
  const put = (scope: string, ws: string) => req("PUT", scope, { conn, ws });
  const meta = (ch: string) => t.chats.chat(ch) as ChatMeta;
  return { ...t, hub, put, req, meta, domain: dom.id };
}

test("项目映射: 项目与项目里的群都继承 origin 的仓库 (原始大小写, 来源带工作区与层); 不在项目里的群不动", async () => {
  const t = await setup();
  assert.equal((await t.put("j:a", "a1b2")).status, 200);
  assert.deepEqual(t.meta("1001").repoInherit, { url: URL_AIOA, from: "hxoa", ws: "HX-AIOA", level: "project" });
  assert.equal(t.meta("1002").repoInherit?.url, URL_AIOA);
  assert.equal(t.meta("1003").repoInherit, undefined);
  assert.equal(t.projects.project("j:a")?.repoInherit?.url, URL_AIOA);
  assert.equal(t.hub.mappings.get({ kind: "project", id: "j:a" })?.binds[0]?.remote, "git@github.com:HengXin666/HX-AIOA.git", "快照记下主远端原始地址");
});

test("就近覆盖与回落: 域映射只改域里的群; 群自己填的优先进触发包; 删映射继承值消失", async () => {
  const t = await setup();
  await t.put("j:a", "a1b2");
  await t.put(`d:${t.domain}`, "c3d4");
  assert.deepEqual(t.meta("1001").repoInherit, { url: URL_UI, from: "hxoa", ws: "HX-UI", level: "domain" }, "地址去掉凭据");
  assert.equal(t.meta("1002").repoInherit?.level, "project");
  assert.equal(effectiveRepoUrl(t.core, "1001"), URL_UI);
  t.chats.patchChat("1001", { repo: "https://github.com/me/mine" });
  assert.equal(effectiveRepoUrl(t.core, "1001"), "https://github.com/me/mine", "群资料填的优先");
  assert.equal(effectiveRepoUrl(t.core, "1002"), URL_AIOA, "没填的群用继承的");
  assert.equal((await t.req("DELETE", `d:${t.domain}`)).status, 200);
  assert.equal(t.meta("1001").repoInherit?.url, URL_AIOA, "回落到项目层");
  await t.req("DELETE", "j:a");
  assert.equal(t.meta("1002").repoInherit, undefined);
  assert.equal(t.projects.project("j:a")?.repoInherit, undefined);
});

test("非 GitHub 远端不当仓库: 群层映射到自建 git 的工作区时群没有继承仓库 (就近一层说了算, 不越过它取项目的)", async () => {
  const t = await setup();
  await t.put("j:a", "a1b2");
  await t.put("r:1002", "e5f6");
  assert.equal(t.meta("1002").repoInherit, undefined);
  assert.equal(t.meta("1001").repoInherit?.url, URL_AIOA);
});

test("挪群: 群移进映射了的项目后重算; 单聊不算; 没变返回 false", async () => {
  const t = await setup();
  await t.put("j:a", "a1b2");
  assert.equal(t.meta("1003").repoInherit, undefined);
  t.projects.place("1003", "j:a", 2);
  assert.equal(await refreshChatRepo(t.core, "1003"), true);
  assert.equal(t.meta("1003").repoInherit?.url, URL_AIOA);
  assert.equal(await refreshChatRepo(t.core, "1003"), false, "没变不写");
});

test("补算: 上线前建的映射 (没有继承值) 唤醒时补一次, 有标记后不再扫", async () => {
  const t = await setup();
  await t.put("j:a", "a1b2");
  const { repoInherit: _r, ...bare } = t.meta("1001");
  t.chats.replaceChat(bare);
  await backfillRepos(t.core, t.hub);
  assert.equal(t.meta("1001").repoInherit?.url, URL_AIOA);
  t.chats.replaceChat(bare);
  await backfillRepos(t.core, t.hub);
  assert.equal(t.meta("1001").repoInherit, undefined, "标记过就不再扫");
});

test("补算: 老绑定只有小写逻辑键时读那台补上原始远端, 显示原样大小写", async () => {
  const t = await setup();
  await t.put("j:a", "a1b2");
  const m = t.hub.mappings.get({ kind: "project", id: "j:a" })!;
  t.hub.mappings.put({ ...m, binds: m.binds.map(({ remote: _r, ...b }) => b) });
  const { repoInherit: _i, ...bare } = t.meta("1001");
  t.chats.replaceChat(bare);
  await backfillRepos(t.core, t.hub);
  assert.equal(t.hub.mappings.get({ kind: "project", id: "j:a" })?.binds[0]?.remote, "git@github.com:HengXin666/HX-AIOA.git");
  assert.equal(t.meta("1001").repoInherit?.url, URL_AIOA);
});
