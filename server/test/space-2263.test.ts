import assert from "node:assert/strict";
import { test } from "node:test";
import { filesCompose, filesSha, renderCtxPacket, type ContextView, type CtxMsg, type CtxPerm, type FileEntry, type FileHistoryReply, type FilePutReply, type FilesTree } from "@hx-aioa/protocol";
import { CONTEXT_ROUTES } from "../src/context/api";
import type { Core, Principal, ReqCtx } from "../src/core";
import { handleCtx } from "../src/ctx/route";
import { CtxService } from "../src/ctx/service";
import { FileStore } from "../src/files/store";
import { ApiFail } from "../src/http";
import { SCOPED_FILE_ROUTES } from "../src/space/api";
import { filesPart, filesStamp, stampsForward } from "../src/space/service";
import { BASE, OWNER_UID, chatCore, memberWho, ownerWho } from "./chat-core";
import { memSql } from "./sql";

// 作用域文件 (#2263): 写读删与修订, 同路径近层覆盖远层, have 沿用, 外接令牌只写群层 memory/ wiki/, context/SKILL.md 与共享上下文同一份, 重放 0 行, 戳只在有文件时出现
const CH = "1001";
const SPACE = `/api/v1/chats/${CH}/space`;
const CONTEXT = `/api/v1/chats/${CH}/context`;
type Hit = { status: number; body: any; headers: Headers };

function fakeBucket(): R2Bucket {
  const m = new Map<string, string>();
  return {
    put: async (k: string, body: string) => (m.set(k, body), { size: body.length }),
    get: async (k: string) => (m.has(k) ? { text: async () => m.get(k)!, arrayBuffer: async () => new TextEncoder().encode(m.get(k)!).buffer } : null),
    delete: async (k: string) => void m.delete(k),
  } as unknown as R2Bucket;
}

/** 数写行: 包一层 memSql, 每条语句的 rowsWritten 累加。 */
function countingSql() {
  const raw = memSql();
  const n = { written: 0 };
  const sql = { exec: (q: string, ...b: unknown[]) => { const c = raw.exec(q, ...(b as never[])); n.written += c.rowsWritten; return c; } } as unknown as SqlStorage;
  return { sql, n };
}

function world(opts: { project?: boolean } = {}) {
  const { sql, n } = countingSql();
  const t = chatCore(["u_mem", "u_out"], sql);
  t.rooms.add(CH, "u_mem", "member");
  t.chats.replaceChat({ channel: CH, updated: 1 } as never);
  if (opts.project) Object.assign(t.projects, { placeOf: (ch: string) => (ch === CH ? { project: "p1", domain: "d1" } : null) });
  const files = new FileStore(t.sql, fakeBucket(), undefined);
  const ctx = new CtxService(t.sql, null, () => t.core);
  Object.assign(t.core, { files, ctx, env: {}, config: { settings: async () => ({}) } });
  return { ...t, n };
}

async function chat(core: Core, who: Principal, method: string, path: string, body?: unknown, routes = SCOPED_FILE_ROUTES): Promise<Hit> {
  const url = new URL(BASE + path);
  const r = routes.find((x) => x.method === method && x.re.test(url.pathname))!;
  const req = new Request(url, { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  try {
    const res = await r.handler({ req, url, params: r.re.exec(url.pathname)!.slice(1), who, core } as ReqCtx);
    const text = await res.text();
    return { status: res.status, headers: res.headers, body: res.headers.get("Content-Type")?.includes("json") ? JSON.parse(text) : text };
  } catch (e) {
    if (e instanceof ApiFail) return { status: e.status, headers: new Headers(), body: { error: e.message } };
    throw e;
  }
}

async function ctxDoor(t: ReturnType<typeof world>, perms: CtxPerm[] = ["read", "send"]) {
  const g = await t.core.ctx.store.issue(OWNER_UID, { kind: "local", name: perms.includes("skills") ? "写 skill 的" : "澈明", scope: { kind: "room", channel: CH }, perms, ttlMs: 86_400_000 });
  t.core.ctx.store.join(t.core.ctx.store.grant(g.grant.id)!);
  return async (method: string, q: string, body?: unknown): Promise<Hit> => {
    const url = new URL(`${BASE}/api/v1/ctx/space${q}`);
    const res = await handleCtx(t.core, new Request(url, { method, headers: { Authorization: `Bearer ${g.token}` }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }), url);
    const text = await res.text();
    return { status: res.status, headers: res.headers, body: res.headers.get("Content-Type")?.includes("json") ? JSON.parse(text) : text };
  };
}

const put = (level: string, path: string, text: string, reason = "写") => ({ level, path, text, reason });

test("写读删与修订: PUT 两版, raw 带版本头, history 新的在前, DELETE 后树里没有, 路径不合法 400", async () => {
  const t = world();
  const a = await chat(t.core, memberWho("u_mem"), "PUT", SPACE, put("room", "memory/约定.md", "先跑测试\n", "首版"));
  assert.equal(a.status, 200, JSON.stringify(a.body));
  const r1 = a.body as FilePutReply;
  assert.equal(r1.changed, true);
  assert.equal(r1.entry?.rev, 1);
  assert.equal(r1.entry?.kind, "memory");
  assert.equal(r1.entry?.size, new TextEncoder().encode("先跑测试\n").length);
  const r2 = (await chat(t.core, ownerWho, "PUT", SPACE, put("room", "memory/约定.md", "先跑测试再提交\n", "补一句"))).body as FilePutReply;
  assert.equal(r2.entry?.rev, 2);
  const raw = await chat(t.core, memberWho("u_mem"), "GET", `${SPACE}/raw?level=room&path=${encodeURIComponent("memory/约定.md")}`);
  assert.equal(raw.body, "先跑测试再提交\n");
  assert.equal(raw.headers.get("X-File-Rev"), "2");
  assert.equal(raw.headers.get("X-File-Sha"), r2.entry?.sha);
  const h = (await chat(t.core, ownerWho, "GET", `${SPACE}/history?level=room&path=memory/${encodeURIComponent("约定.md")}`)).body as FileHistoryReply;
  assert.deepEqual(h.history.map((x) => [x.rev, x.reason, x.deleted]), [[2, "补一句", false], [1, "首版", false]]);
  const tree = (await chat(t.core, ownerWho, "GET", SPACE)).body as FilesTree;
  assert.deepEqual(tree.files?.map((f) => [f.path, f.level, f.editable]), [["memory/约定.md", "room", true]]);
  assert.equal(tree.sha, r2.sha);
  const d = (await chat(t.core, ownerWho, "DELETE", `${SPACE}?level=room&path=${encodeURIComponent("memory/约定.md")}&reason=过时`)).body as FilePutReply;
  assert.equal(d.changed, true);
  assert.equal(d.sha, "");
  assert.deepEqual(((await chat(t.core, ownerWho, "GET", SPACE)).body as FilesTree).files, []);
  assert.equal((await chat(t.core, ownerWho, "GET", `${SPACE}/raw?level=room&path=${encodeURIComponent("memory/约定.md")}`)).status, 404);
  const again = (await chat(t.core, ownerWho, "PUT", SPACE, put("room", "memory/约定.md", "回来了\n"))).body as FilePutReply;
  assert.equal(again.entry?.rev, 4, "删了再写接着编号");
  assert.equal((await chat(t.core, ownerWho, "PUT", SPACE, put("room", "../x.md", "x"))).status, 400);
  assert.equal((await chat(t.core, ownerWho, "PUT", SPACE, put("room", "skills/只有名字", "x"))).status, 400);
  assert.equal((await chat(t.core, memberWho("u_out"), "GET", SPACE)).status, 404);
});

test("同路径近层覆盖远层: 群层盖住项目层, shadowed 标出, 指纹与合成一致; 项目层只有主账号能写", async () => {
  const t = world({ project: true });
  const p = await chat(t.core, ownerWho, "PUT", SPACE, put("project", "skills/review/SKILL.md", "项目版\n"));
  assert.equal(p.status, 200, JSON.stringify(p.body));
  assert.equal((await chat(t.core, memberWho("u_mem"), "PUT", SPACE, put("project", "skills/review/SKILL.md", "x"))).status, 403);
  await chat(t.core, ownerWho, "PUT", SPACE, put("domain", "wiki/交接.md", "域文档\n"));
  await chat(t.core, memberWho("u_mem"), "PUT", SPACE, put("room", "skills/review/SKILL.md", "群版\n"));
  const tree = (await chat(t.core, memberWho("u_mem"), "GET", SPACE)).body as FilesTree;
  assert.deepEqual(tree.layers.map((l) => [l.level, l.scope, l.count]), [["project", "project:p1", 1], ["domain", "domain:d1", 1], ["room", `room:${CH}`, 1]]);
  const skill = tree.files!.find((f) => f.path === "skills/review/SKILL.md")!;
  assert.equal(skill.level, "room");
  assert.deepEqual(skill.shadowed, ["project"]);
  assert.equal(skill.editable, true);
  assert.equal(tree.files!.find((f) => f.path === "wiki/交接.md")?.editable, false, "成员改不了域层");
  assert.equal(tree.sha, filesSha(filesCompose(tree.files as FileEntry[])));
  const raw = await chat(t.core, ownerWho, "GET", `${SPACE}/raw?level=project&path=skills/review/SKILL.md`);
  assert.equal(raw.body, "项目版\n", "远层被盖住也能按层读");
});

test("have 等于指纹回 same 不带文件; 没有文件时指纹为空, have= 也是 same", async () => {
  const t = world();
  const empty = (await chat(t.core, ownerWho, "GET", `${SPACE}?have=`)).body as FilesTree;
  assert.deepEqual(empty, { room: CH, sha: "", same: true, layers: [{ level: "room", scope: `room:${CH}`, count: 0 }] });
  const r = (await chat(t.core, ownerWho, "PUT", SPACE, put("room", "wiki/a.md", "a"))).body as FilePutReply;
  const same = (await chat(t.core, ownerWho, "GET", `${SPACE}?have=${r.sha}`)).body as FilesTree;
  assert.equal(same.same, true);
  assert.equal(same.files, undefined);
  const diff = (await chat(t.core, ownerWho, "GET", `${SPACE}?have=old`)).body as FilesTree;
  assert.equal(diff.files?.length, 1);
});

test("外接令牌: 群层 memory/ 能写, skill 与项目层不能; 读树与 raw 与账号门一致", async () => {
  const t = world({ project: true });
  const door = await ctxDoor(t);
  const ok = await door("PUT", "", { room: CH, ...put("room", "memory/x.md", "记一笔\n") });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.entry.by.id.startsWith("ctx:"), true);
  assert.equal((await door("PUT", "", { room: CH, ...put("project", "memory/x.md", "x") })).status, 403);
  assert.equal((await door("PUT", "", { room: CH, ...put("room", "skills/a/SKILL.md", "x") })).status, 403);
  assert.equal((await door("PUT", "", { room: "别的群", ...put("room", "memory/x.md", "x") })).status, 403);
  const tree = await door("GET", `?room=${CH}`);
  assert.equal(tree.status, 200);
  assert.deepEqual(tree.body.files.map((f: FileEntry) => f.path), ["memory/x.md"]);
  assert.equal(tree.body.sha, ((await chat(t.core, ownerWho, "GET", SPACE)).body as FilesTree).sha);
  assert.equal((await door("GET", `/raw?room=${CH}&level=room&path=memory/x.md`)).body, "记一笔\n");
  assert.equal((await door("DELETE", `?room=${CH}&level=room&path=memory/x.md&reason=r`)).body.changed, true);
  const viaQuery = await door("PUT", `?room=${CH}`, put("room", "wiki/q.md", "群在查询串\n"));
  assert.equal(viaQuery.status, 200, "PUT 的群也可只在 ?room=");
});

test("外接令牌 skills 权限 (#2313): 有它群层 skills/ 能写能读回能删, 没有 403 且指明去哪勾; memory/ 不受影响, 项目层照旧拒", async () => {
  const t = world({ project: true });
  const plain = await ctxDoor(t);
  const no = await plain("PUT", "", { room: CH, ...put("room", "skills/派活/SKILL.md", "x") });
  assert.equal(no.status, 403);
  assert.match(no.body.error, /skills \(写共享 skill\) 权限/);
  assert.match(no.body.error, /群里的 Agent → 这个 Agent 的 管理 → 权限/);
  assert.equal((await plain("PUT", "", { room: CH, ...put("room", "memory/m.md", "m\n") })).status, 200, "没有 skills 也照旧写 memory/");
  const door = await ctxDoor(t, ["read", "send", "skills"]);
  const ok = await door("PUT", "", { room: CH, ...put("room", "skills/派活/SKILL.md", "---\nname: 派活\n---\n先读议题\n", "从记忆搬过来") });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.entry.kind, "skill");
  assert.equal((await door("GET", `/raw?room=${CH}&level=room&path=${encodeURIComponent("skills/派活/SKILL.md")}`)).body, "---\nname: 派活\n---\n先读议题\n");
  const tree = (await door("GET", `?room=${CH}`)).body as FilesTree;
  assert.equal(tree.files!.find((f) => f.path === "skills/派活/SKILL.md")?.editable, true);
  assert.equal((await door("PUT", "", { room: CH, ...put("room", "wiki/w.md", "w\n") })).status, 200, "有 skills 也照旧写 wiki/");
  assert.equal((await door("PUT", "", { room: CH, ...put("project", "skills/派活/SKILL.md", "x") })).status, 403, "项目层仍只有主账号");
  assert.equal((await plain("DELETE", `?room=${CH}&level=room&path=${encodeURIComponent("skills/派活/SKILL.md")}&reason=r`)).status, 403, "没有 skills 删不了");
  assert.equal((await door("DELETE", `?room=${CH}&level=room&path=${encodeURIComponent("skills/派活/SKILL.md")}&reason=r`)).body.changed, true);
});

test("context/SKILL.md 就是共享上下文: /space 读到 /context 的正文, 经 /space 写留 ctx_rev 修订, 旧接口读到同一份", async () => {
  const t = world();
  await chat(t.core, ownerWho, "PUT", CONTEXT, { level: "room", text: "## 能做\n- 读", reason: "首版" }, CONTEXT_ROUTES);
  const tree = (await chat(t.core, ownerWho, "GET", SPACE)).body as FilesTree;
  const f = tree.files!.find((x) => x.path === "context/SKILL.md")!;
  assert.equal(f.kind, "context");
  assert.equal(f.rev, 1);
  assert.ok(f.size > 0, "size 取文件表里那一版正文的大小");
  const raw = await chat(t.core, ownerWho, "GET", `${SPACE}/raw?level=room&path=context/SKILL.md`);
  const view = (await chat(t.core, ownerWho, "GET", CONTEXT, undefined, CONTEXT_ROUTES)).body as ContextView;
  assert.equal(raw.body, view.layers[0]!.text);
  assert.equal(raw.headers.get("X-File-Sha"), view.layers[0]!.sha);
  assert.equal((await chat(t.core, ownerWho, "PUT", SPACE, put("room", "context/SKILL.md", "x", ""))).status, 400, "改规章要理由");
  const w = (await chat(t.core, memberWho("u_mem"), "PUT", SPACE, put("room", "context/SKILL.md", "## 能做\n- 写", "经作用域文件改"))).body as FilePutReply;
  assert.equal(w.changed, true);
  assert.equal(w.entry?.rev, 2);
  const after = (await chat(t.core, ownerWho, "GET", CONTEXT, undefined, CONTEXT_ROUTES)).body as ContextView;
  assert.equal(after.rev, 2);
  assert.equal(after.history[0]?.reason, "经作用域文件改");
  assert.match(after.text, /- 写/);
  const h = (await chat(t.core, ownerWho, "GET", `${SPACE}/history?level=room&path=context/SKILL.md`)).body as FileHistoryReply;
  assert.deepEqual(h.history.map((x) => x.rev), [2, 1]);
  const d = (await chat(t.core, ownerWho, "DELETE", `${SPACE}?level=room&path=context/SKILL.md&reason=清空`)).body as FilePutReply;
  assert.equal(d.changed, true);
  assert.equal(((await chat(t.core, ownerWho, "GET", SPACE)).body as FilesTree).files?.length, 0, "清空的规章不列");
});

test("重放同一个 PUT 写 0 行; 删一个不存在的也写 0 行", async () => {
  const t = world();
  const body = put("room", "wiki/a.md", "同一份\n");
  await chat(t.core, ownerWho, "PUT", SPACE, body);
  const before = t.n.written;
  const r = (await chat(t.core, ownerWho, "PUT", SPACE, body)).body as FilePutReply;
  assert.equal(r.changed, false);
  assert.equal(r.entry?.rev, 1);
  await chat(t.core, ownerWho, "DELETE", `${SPACE}?level=room&path=wiki/none.md`);
  assert.equal(t.n.written, before);
});

test("戳: 没有文件时触发包与转发都没有 files; 有文件后带指纹, 文本包首部多一行", async () => {
  const t = world();
  assert.equal(filesStamp(t.core, CH), null);
  assert.deepEqual(filesPart(t.core, CH), {});
  assert.equal(stampsForward(t.core, CH), "");
  const r = (await chat(t.core, ownerWho, "PUT", SPACE, put("room", "memory/a.md", "a"))).body as FilePutReply;
  assert.deepEqual(filesPart(t.core, CH), { files: { sha: r.sha } });
  assert.equal(stampsForward(t.core, CH), `(本群 id ${CH} 的作用域文件 files=${r.sha})`, "派活只给指纹, 不带命令");
  const line = `files=${r.sha} 本群有作用域文件 (skill, 记忆, 文档, 规章), 动手前同步: hxaioa ctx space ${CH}`;
  const trigger = { seq: 5, ts: 1, room: CH, from: "u_mem", name: "成员", kind: "text", text: "@我 做" } as unknown as CtxMsg;
  assert.equal(renderCtxPacket({ trigger, chain: [], context: [], cursor: 5, ...filesPart(t.core, CH) }).split("\n")[1], line);
  assert.doesNotMatch(renderCtxPacket({ trigger, chain: [], context: [], cursor: 5 }), /files=/);
});
