import assert from "node:assert/strict";
import { test } from "node:test";
import { ctxSourceId, type CtxScope, type Envelope, type Project } from "@hx-aioa/protocol";
import { CtxService } from "../src/ctx/service";
import { handleCtx } from "../src/ctx/route";
import { FileStore } from "../src/files/store";
import { checkTicket } from "../src/files/ticket";
import { BASE, OWNER_UID, chatCore } from "./chat-core";

// Workers 才有 timingSafeEqual, 测试里补一个
const subtle = crypto.subtle as SubtleCrypto & { timingSafeEqual?: (a: ArrayBufferView, b: ArrayBufferView) => boolean };
subtle.timingSafeEqual ??= (a, b) => Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)) === 0;

// 外接令牌传文件 (#1033 片3): 登记同 /files, 判权按令牌范围与 send 权限, 发消息带 file 挂上附件
const WS = "w:team";
const G1 = "1001";
const G3 = "1003";
const PNG = { name: "图.png", size: 4, mime: "image/png" };
const proj = (id: string, access: Project["access"]): Project => ({ id, workspace: WS, name: id, access, status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });

function setup() {
  const t = chatCore(["u_in"]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  const files = new FileStore(t.sql, {} as R2Bucket, undefined);
  Object.assign(t.core, { ctx, files, env: { TOKEN_SECRET: "k", AUTH_TOKEN: "k" }, config: { settings: async () => ({}) } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  t.projects.joinWorkspace(WS, "u_in", "member");
  t.projects.ensureProject(proj("j:a", "workspace"));
  t.projects.ensureProject(proj("j:b", "invite"));
  t.projects.place(G1, "j:a", 0);
  t.projects.place(G3, "j:b", 0);
  const grant = (scope: CtxScope, perms: ("read" | "send")[] = ["read", "send"]) => ctx.store.issue(OWNER_UID, { kind: "local", name: "Codex", scope, perms, ttlMs: 86_400_000 });
  const req = async (token: string, path: string, body: unknown) => {
    const url = new URL(`${BASE}/api/v1/ctx${path}`);
    const res = await handleCtx(t.core, new Request(url, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body) }), url);
    return { status: res.status, body: JSON.parse(await res.text()) as Record<string, any> };
  };
  return { ...t, files, grant, req };
}

test("ctx 传文件: 登记拿上传地址, 传完后 send 带 file 挂进消息, 上传者是 ctx:<令牌 id>", async () => {
  const t = setup();
  const g = await t.grant({ kind: "room", channel: G1 });
  const made = await t.req(g.token, "/files", { room: G1, ...PNG });
  assert.equal(made.status, 200, JSON.stringify(made.body));
  assert.match(made.body.upload, /^\/api\/v1\/files\/f_[^/]+\/data\?/);
  assert.equal(made.body.chunks, undefined);
  const id = made.body.file.id as string;
  assert.equal(t.files.row(id), null, "登记不写库 (#1893), 元数据签在上传票据里");
  const up = new URL(made.body.upload, BASE);
  const tk = (await checkTicket(t.core.env, "up", id, up))!;
  assert.deepEqual(tk.meta, { grp: G1, name: PNG.name, mime: "image/png", by: ctxSourceId(g.grant.id) });
  const early = await t.req(g.token, "/send", { room: G1, text: "[文件] 图.png", file: id });
  assert.equal(early.status, 400);
  assert.match(early.body.error, /还没传完/);
  assert.ok(t.files.done(id, PNG.size, undefined, { ...tk.meta!, store: tk.store }));
  const row = t.files.row(id)!;
  assert.deepEqual([row.grp, row.by, row.mime, row.done, row.refs], [G1, ctxSourceId(g.grant.id), "image/png", 1, 0]);
  const sent = await t.req(g.token, "/send", { room: G1, text: "[文件] 图.png", file: id });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  const ev = t.store.bySeq(sent.body.seq) as Envelope & { kind: "event" };
  assert.deepEqual(ev.data.file, { id, ...PNG });
});

test("ctx 传文件判权: 没 send 403, 范围外的群 403, 缺 room / 名字 400, 坏 file 400", async () => {
  const t = setup();
  const ro = await t.grant({ kind: "room", channel: G1 }, ["read"]);
  const denied = await t.req(ro.token, "/files", { room: G1, ...PNG });
  assert.equal(denied.status, 403);
  assert.match(denied.body.error, /外接令牌缺少 send 权限/);
  const g = await t.grant({ kind: "room", channel: G1 });
  assert.equal((await t.req(g.token, "/files", { room: G3, ...PNG })).status, 403);
  assert.equal((await t.req(g.token, "/files", PNG)).status, 400);
  assert.equal((await t.req(g.token, "/files", { room: G1, size: 4 })).status, 400);
  assert.equal((await t.req(g.token, "/send", { room: G1, text: "x", file: 3 })).status, 400);
  assert.equal((await t.req(g.token, "/send", { room: G1, text: "x", file: "f_nope" })).status, 400);
});

test("ctx 分片提交只认上传它的令牌; 别的群的文件不能挂", async () => {
  const t = setup();
  const a = await t.grant({ kind: "room", channel: G1 });
  const b = await t.grant({ kind: "room", channel: G1 });
  // 只有分片上传登记时建行 (#1893), 这里直接建一行 a 登记的分片
  const id = t.files.create(G1, "big.bin", 4, "a/b", ctxSourceId(a.grant.id), "cfd").id;
  const other = await t.req(b.token, `/files/${id}/commit`, { receipts: ["r"] });
  assert.equal(other.status, 403);
  const far = t.files.create(G3, "外.txt", 1, "text/plain", "user:u_x");
  t.files.done(far.id, 1);
  const sent = await t.req(a.token, "/send", { room: G1, text: "x", file: far.id });
  assert.equal(sent.status, 400);
});

test("切点 agent.file.upload: 插件拦下时回 403 与原因, 不登记", async () => {
  const t = setup();
  const seen: unknown[] = [];
  const aspect = { plugin: "p", run: async (x: unknown) => (seen.push(x), { skip: true, reason: "这个群不收文件" }) };
  Object.assign(t.core, { l2a: { aspects: (p: string) => (p === "agent.file.upload" ? [aspect] : []) } });
  const g = await t.grant({ kind: "room", channel: G1 });
  const r = await t.req(g.token, "/files", { room: G1, ...PNG });
  assert.equal(r.status, 403);
  assert.equal(r.body.error, "这个群不收文件");
  assert.deepEqual(Object.keys(seen[0] as object).sort(), ["grant", "mime", "name", "room", "size"]);
});

// 外接令牌取文件 (#1047): read 权限, 群读得到才回短时地址; 范围外 403, 不存在 404, 切点可拦
async function sentFile(t: ReturnType<typeof setup>, token: string) {
  const f = t.files.create(G1, PNG.name, PNG.size, PNG.mime, "user:u_in");
  t.files.done(f.id, PNG.size);
  const sent = await t.req(token, "/send", { room: G1, text: "看图", file: f.id });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  return { id: f.id, seq: sent.body.seq as number };
}

async function getFile(t: ReturnType<typeof setup>, token: string, path: string) {
  const url = new URL(`${BASE}/api/v1/ctx/file/${path}`);
  const res = await handleCtx(t.core, new Request(url, { headers: { Authorization: `Bearer ${token}` } }), url);
  return { status: res.status, body: JSON.parse(await res.text()) as Record<string, any> };
}

test("ctx file: 按消息 seq, 文件 id 加 seq 或文件 id 换短时地址, 带原名, mime 与大小", async () => {
  const t = setup();
  const g = await t.grant({ kind: "room", channel: G1 });
  const { id, seq } = await sentFile(t, g.token);
  for (const path of [String(seq), `${id}?seq=${seq}`, id]) {
    const r = await getFile(t, g.token, path);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.match(r.body.url, new RegExp(`^/api/v1/files/${id}/data\\?.*&n=`));
    assert.deepEqual([r.body.name, r.body.mime, r.body.size], [PNG.name, PNG.mime, PNG.size]);
    assert.ok(r.body.expires > Date.now());
  }
});

test("ctx file 判权: 范围外的群 403, 没 read 403, 不存在 404, seq 不带这个文件 404", async () => {
  const t = setup();
  const g = await t.grant({ kind: "room", channel: G1 });
  const { id, seq } = await sentFile(t, g.token);
  const far = t.files.create(G3, "外.txt", 1, "text/plain", "user:u_x");
  t.files.done(far.id, 1);
  assert.equal((await getFile(t, g.token, far.id)).status, 403);
  assert.equal((await getFile(t, g.token, `${far.id}?seq=${seq}`)).status, 404);
  assert.equal((await getFile(t, g.token, "f_nope")).status, 404);
  assert.equal((await getFile(t, g.token, `${id}?seq=999999`)).status, 404);
  const text = await t.req(g.token, "/send", { room: G1, text: "没附件" });
  assert.equal((await getFile(t, g.token, String(text.body.seq))).status, 404, "不带文件的消息 404");
  const wo = await t.grant({ kind: "room", channel: G1 }, ["send"]);
  const denied = await getFile(t, wo.token, id);
  assert.equal(denied.status, 403);
  assert.match(denied.body.error, /外接令牌缺少 read 权限/);
  const other = await t.grant({ kind: "room", channel: G3 });
  assert.equal((await getFile(t, other.token, `${id}?seq=${seq}`)).status, 403);
});

test("切点 agent.file.read: 插件拦下时回 403 与原因", async () => {
  const t = setup();
  const g = await t.grant({ kind: "room", channel: G1 });
  const { id, seq } = await sentFile(t, g.token);
  const seen: unknown[] = [];
  const aspect = { plugin: "p", run: async (x: unknown) => (seen.push(x), { skip: true, reason: "这个文件不给 Agent" }) };
  Object.assign(t.core, { l2a: { aspects: (p: string) => (p === "agent.file.read" ? [aspect] : []) } });
  const r = await getFile(t, g.token, `${id}?seq=${seq}`);
  assert.equal(r.status, 403);
  assert.equal(r.body.error, "这个文件不给 Agent");
  assert.deepEqual(Object.keys(seen[0] as object).sort(), ["file", "grant", "room", "seq"]);
});
