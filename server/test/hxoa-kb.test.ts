import assert from "node:assert/strict";
import { test } from "node:test";
import { KB_SNIPPET_MAX, PATH_CTX_KB, kbCite, kbCites, kbRepoHits, kbRepoRef, parseKbPrRef, parseKbRepoRef, type CtxGrantIssued, type CtxKbResult, type Project } from "@hx-aioa/protocol";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { handleCtx } from "../src/ctx/route";
import { CtxService } from "../src/ctx/service";
import { ApiFail } from "../src/http";
import { MAPPING_ROUTES } from "../src/hxoa/mapping-api";
import { HxoaHub } from "../src/hxoa/plugin";
import { BASE as HUB, OWNER_UID, call, chatCore, memberWho } from "./chat-core";
import { hxoaHost } from "./hxoa-aspects";

// #970 片 1: 知识库机器侧来源 repo / pr, hxoa 插件按授权的工作区问 hxoad (假的两台), 机器顺序回落, 都离线 repoOffline, 旧版 404 不报错
const env = { TOKEN_SECRET: "s3cret" } as never;
const ADMIN = "hxadm_abcdefgh12345678";
const M1 = "https://h1.example";
const M2 = "https://h2.example";
const WS = "w:team";
const G1 = "1001";
const WS_ID = "a1b2";
const SHA = "1a2b3c4";

type Machine = { down: boolean; old: boolean; hits: unknown[]; asked: string[] };

/** 两台假 hxoad: 建连接令牌, 知识库检索按 q 回设好的命中; down 连不上, old 没有检索接口 (404 无正文, 同旧版)。 */
function fakeHxoad() {
  const m: Record<string, Machine> = { [M1]: { down: false, old: false, hits: [], asked: [] }, [M2]: { down: false, old: false, hits: [], asked: [] } };
  let n = 0;
  const net = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const u = new URL(String(input));
    const me = m[u.origin]!;
    if (me.down) throw new TypeError("fetch failed");
    if (new Headers(init?.headers).get("Authorization") !== `Bearer ${ADMIN}`) return Response.json({ ok: false }, { status: 401 });
    const k = `${init?.method ?? "GET"} ${u.pathname.replace("/v1/admin", "")}`;
    if (k === "GET /hello") return Response.json({ ok: true, server: "hxoad/2.15.0", admin: "aioa", public_url: u.origin });
    if (k === "GET /state") return Response.json({ ok: true, server: "hxoad/2.15.0", public_url: u.origin, workspaces: [{ id: WS_ID, name: "HX-AIOA", path: "/x", workers: true, exec: true, git: true, online: 0, tokens: [] }] });
    if (k === `POST /workspaces/${WS_ID}/tokens`) {
      const id = `t${++n}`;
      return Response.json({ ok: true, token: { id, label: `l${n}`, secret: `hx_conn_${id}_0123456789` }, prompt: "" });
    }
    if (k === `GET /workspaces/${WS_ID}/kb/search`) {
      if (me.old) return new Response("", { status: 404 });
      me.asked.push(`${u.searchParams.get("q")}|${u.searchParams.get("limit")}`);
      return Response.json({ ok: true, hits: me.hits });
    }
    return Response.json({ ok: false, error: "not found" }, { status: 404 });
  };
  return { m, net: net as typeof fetch };
}

const proj = (id: string): Project => ({ id, workspace: WS, name: id, access: "invite", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });
const repoHit = (path: string, title: string, score = 5) => ({ source: "repo", ref: kbRepoRef(path, SHA, "分组树"), title, snippet: `${title} 409 重读重放`, at: 1, score });

// 项目 j:a 映射两台机器 (先 M1 后 M2) 的同一个工作区; u_in 接入云 Agent
async function setup() {
  const t = chatCore(["u_pa", "u_in"]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const { m, net } = fakeHxoad();
  const hub = new HxoaHub(env, t.sql, OWNER_UID, net);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, l2a: hxoaHost(hub, () => t.core) });
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of ["u_pa", "u_in"]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj("j:a"));
  t.projects.joinProject("j:a", "u_pa", "admin");
  t.projects.joinProject("j:a", "u_in", "member");
  t.projects.place(G1, "j:a", 0);
  const c1 = (await hub.of("u_pa").add({ name: "本机", base: M1, token: ADMIN })).id;
  const c2 = (await hub.of("u_pa").add({ name: "VPS", base: M2, token: ADMIN })).id;
  const req = (uid: string, routes: typeof CTX_GRANT_ROUTES, method: string, path: string, body?: unknown) =>
    call(t.core, routes, memberWho(uid), method, `/api/v1${path}`, body).catch((e: unknown) => {
      if (e instanceof ApiFail) return { status: e.status, etag: null, body: { error: e.message } as Record<string, unknown> };
      throw e;
    });
  assert.equal((await req("u_pa", MAPPING_ROUTES, "PUT", "/mappings/j%3Aa", { binds: [{ conn: c1, ws: WS_ID }, { conn: c2, ws: WS_ID }] })).status, 200);
  const issue = async (body: Record<string, unknown> = {}) => (await req("u_in", CTX_GRANT_ROUTES, "POST", "/ctx-grants", { kind: "cloud-user", product: "muse", scope: { kind: "room", channel: G1 }, perms: ["read", "listen", "send"], workspace: true, ...body })).body as unknown as CtxGrantIssued;
  const kb = async (token: string, q: string, more = "") => {
    const url = new URL(`${HUB}${PATH_CTX_KB}?q=${encodeURIComponent(q)}${more}`);
    const r = await handleCtx(t.core, new Request(url, { headers: { Authorization: `Bearer ${token}` } }), url);
    return { status: r.status, body: (await r.json()) as CtxKbResult };
  };
  return { ...t, ctx, hub, m, issue, kb };
}

const refs = (b: CtxKbResult) => b.hits.map((h) => kbCite(h));

test("协议: repo 引用 路径#锚@短 sha 拼解往返, 锚可省, 不收 .. 与非 sha; pr 引用是 PR 号; hxoad 命中只收认得的并截摘录", () => {
  const ref = kbRepoRef("docs/design/workspace-knowledge.md", SHA, "4-索引");
  assert.deepEqual(parseKbRepoRef(ref), { path: "docs/design/workspace-knowledge.md", anchor: "4-索引", sha: SHA });
  assert.deepEqual(parseKbRepoRef(kbRepoRef("AGENTS.md", SHA)), { path: "AGENTS.md", sha: SHA });
  assert.deepEqual(kbCites(`见 [kb:repo:${ref}] 与 [kb:pr:977]`), [{ source: "repo", ref }, { source: "pr", ref: "977" }]);
  for (const bad of ["../x.md@1a2b3c4", "a//b.md@1a2b3c4", "a.md@zzzzzzz", "a.md"]) assert.equal(parseKbRepoRef(bad), null, bad);
  assert.equal(parseKbPrRef("977"), 977);
  assert.equal(parseKbPrRef("0"), null);
  const got = kbRepoHits([repoHit("AGENTS.md", "规矩"), { ...repoHit("a.md", "x"), source: "topic" }, { ...repoHit("a.md", "x"), ref: "../a.md@1a2b3c4" }, { source: "pr", ref: "977", title: "#977", snippet: "长".repeat(400), at: 2, score: 1 }, { source: "pr", ref: "9", title: "零分", score: 0 }, null]);
  assert.deepEqual(got.map((h) => `${h.source}:${h.ref}`), [`repo:${kbRepoRef("AGENTS.md", SHA, "分组树")}`, "pr:977"]);
  assert.equal(got[1]!.snippet.length, KB_SNIPPET_MAX + 1);
  assert.equal(kbRepoHits({ hits: [] }).length, 0);
});

test("来源: 授权带工作区标记的才列 repo / pr (可用); 没开工作区的不出现, 指定 source=repo 400", async () => {
  const t = await setup();
  const ws = await t.issue();
  const plain = await t.issue({ workspace: false, name: "Muse 2" });
  const a = await t.kb(ws.token, "分组树");
  assert.equal(a.status, 200);
  assert.deepEqual(a.body.sources.filter((s) => s.id === "repo" || s.id === "pr"), [{ id: "repo", name: "仓库文档", ok: true }, { id: "pr", name: "已合入 PR", ok: true }]);
  const b = await t.kb(plain.token, "分组树");
  assert.deepEqual(b.body.sources.map((s) => s.id), ["topic", "handoff", "pick"]);
  assert.equal((await t.kb(plain.token, "分组树", "&source=repo")).status, 400);
  assert.equal(t.m[M1]!.asked.length + t.m[M2]!.asked.length, 1, "只有开了工作区的那次问了 hxoad (不指定来源时含 repo / pr)");
});

test("检索: 问映射里第一台在线的 (带问句与条数), 命中带出处; 第一台连不上回落第二台; 都连不上 repoOffline 不报错; 只要 topic 不问 hxoad", async () => {
  const t = await setup();
  const g = await t.issue();
  t.m[M1]!.hits = [repoHit("docs/design/workspace-knowledge.md", "分组树防覆盖")];
  t.m[M2]!.hits = [repoHit("AGENTS.md", "分组树口径")];
  const a = await t.kb(g.token, "分组树", "&limit=5");
  assert.deepEqual(refs(a.body), [`[kb:repo:${kbRepoRef("docs/design/workspace-knowledge.md", SHA, "分组树")}]`]);
  assert.deepEqual(t.m[M1]!.asked, ["分组树|5"]);
  assert.equal(t.m[M2]!.asked.length, 0, "第一台答上了不问第二台");
  assert.equal(a.body.repoOffline, undefined);
  t.m[M1]!.down = true;
  assert.deepEqual(refs((await t.kb(g.token, "分组树")).body), [`[kb:repo:${kbRepoRef("AGENTS.md", SHA, "分组树")}]`], "回落第二台");
  t.m[M2]!.down = true;
  const off = await t.kb(g.token, "分组树");
  assert.equal(off.status, 200);
  assert.deepEqual([off.body.hits.length, off.body.repoOffline], [0, true]);
  t.m[M1]!.down = t.m[M2]!.down = false;
  t.m[M1]!.asked = [];
  await t.kb(g.token, "分组树", "&source=topic");
  assert.equal(t.m[M1]!.asked.length, 0, "没要机器侧来源不问");
});

test("旧版 hxoad 没有检索接口 (404): 当没有命中, 不算离线不报错; 吊销后 401", async () => {
  const t = await setup();
  const g = await t.issue();
  t.m[M1]!.old = t.m[M2]!.old = true;
  const r = await t.kb(g.token, "分组树");
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.hits.length, r.body.repoOffline], [0, undefined]);
  t.ctx.store.revoke("u_in", g.grant.id);
  assert.equal((await t.kb(g.token, "分组树")).status, 401);
});
