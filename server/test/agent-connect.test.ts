import assert from "node:assert/strict";
import { test } from "node:test";
import { AGENT_NAME_MAX, CTX_SOURCE_TYPE, PATH_CHAT_AGENTS, type CtxChatBots, type Project } from "@hx-aioa/protocol";
import { CHAT_ROUTES } from "../src/api-chats";
import { ChatStore } from "../src/chat-store";
import type { Core } from "../src/core";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { CTX_MENTION_ROUTES } from "../src/ctx/mention";
import { handleCtx } from "../src/ctx/route";
import { CtxService } from "../src/ctx/service";
import { CtxStore } from "../src/ctx/store";
import { DEFAULT_BOOK } from "../src/prompts/book";
import { BASE, OWNER_UID, call, chatCore, memberWho, ownerWho } from "./chat-core";
import { memSql } from "./sql";

// 接入弹窗 (#586): 名称随请求提交并校验, 默认名按产品避开重名; 种类由数据推导, 不兜底成本地 Agent
const WS = "w:team";
const G1 = "1001";
const A = "u_a";
const B = "u_b";
const proj: Project = { id: "j:a", workspace: WS, name: "产品组", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 };

function setup() {
  const t = chatCore([A, B]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) } });
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of [A, B]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj);
  t.projects.place(G1, "j:a", 0);
  const issue = async (uid: string, body: Record<string, unknown>) => call(t.core, CTX_GRANT_ROUTES, memberWho(uid), "POST", "/api/v1/ctx-grants", { scope: { kind: "room", channel: G1 }, perms: ["read", "listen", "send"], ...body }).catch((e: { status: number }) => ({ status: e.status, body: {} as never }));
  const bots = async () => (await call(t.core, CTX_MENTION_ROUTES, memberWho(A), "GET", `/api/v1/chats/${G1}/ctx`)).body as CtxChatBots;
  return { ...t, ctx, issue, bots };
}

test("默认名: 产品名, 群里已有同名 (含别人接入的) 加序号; 没点产品用种类名", async () => {
  const t = setup();
  assert.equal((await t.issue(A, { kind: "cloud-user", product: "hark" })).body.grant.name, "Hark");
  assert.equal((await t.issue(B, { kind: "cloud-user", product: "hark" })).body.grant.name, "Hark 2", "别人接入的同名也避开");
  assert.equal((await t.issue(A, { kind: "local", product: "codex" })).body.grant.name, "Codex");
  assert.equal((await t.issue(A, { kind: "local", product: "other" })).body.grant.name, "本地 Agent");
});

test("名称随请求提交: 去首尾空白, 空白与超长拒收, 自己重名 409", async () => {
  const t = setup();
  assert.equal((await t.issue(A, { kind: "cloud-user", product: "hark", name: "  写周报的 Hark " })).body.grant.name, "写周报的 Hark");
  for (const name of ["", "   ", "字".repeat(AGENT_NAME_MAX + 1), 7]) assert.equal((await t.issue(A, { kind: "local", name })).status, 400, `拒收 ${String(name)}`);
  assert.equal((await t.issue(A, { kind: "local", name: "字".repeat(AGENT_NAME_MAX) })).status, 200);
  assert.equal((await t.issue(A, { kind: "local", name: "写周报的 Hark" })).status, 409);
});

test("高级设置随请求生效: 权限, 谁能 @, 有效期", async () => {
  const t = setup();
  const r = (await t.issue(A, { kind: "cloud-user", product: "hark", perms: ["read", "send"], mention: { mode: "all" }, ttlDays: 7 })).body.grant;
  assert.deepEqual(r.perms, ["read", "send"]);
  assert.deepEqual(r.mention, { mode: "all" });
  assert.ok(Math.abs(r.expires - r.created - 7 * 86_400_000) < 1000);
});

test("种类: 没给时按产品推导, 与产品不符或认不出拒收, 不兜底本地", async () => {
  const t = setup();
  assert.equal((await t.issue(A, { product: "hark" })).body.grant.kind, "cloud-user", "没给 kind 时按只在云清单里的产品");
  assert.equal((await t.issue(A, { kind: "local", product: "manus" })).status, 400, "种类与产品不符拒收");
  assert.equal((await t.issue(A, { product: "codex" })).body.grant.kind, "local");
  assert.equal((await t.issue(A, {})).status, 400, "没种类也没产品");
  assert.equal((await t.issue(A, { kind: "local", product: "other" })).body.grant.kind, "local", "两边都有的产品看请求的种类");
});

test("在读列表带令牌名与产品; 发的消息来源盖上种类, 令牌结束后仍认得", async () => {
  const t = setup();
  const r = (await t.issue(A, { kind: "cloud-user", product: "hark" })).body;
  const [bot] = (await t.bots()).bots;
  assert.equal(bot!.label, "Hark");
  assert.equal(bot!.product, "hark");
  assert.equal(bot!.kind, "cloud-user");
  const url = new URL(`${BASE}/api/v1/ctx/send`);
  const res = await handleCtx(t.core, new Request(url, { method: "POST", headers: { Authorization: `Bearer ${r.token}`, "Content-Type": "application/json" }, body: JSON.stringify({ room: G1, text: "收到" }) }), url);
  const { seq } = (await res.json()) as { seq: number };
  t.ctx.store.revoke(A, r.grant.id);
  const ev = t.store.bySeq(seq)!;
  assert.equal(ev.source.type, CTX_SOURCE_TYPE);
  assert.equal(ev.source.kind, "cloud-user");
});

test("开库时按数据改正种类: #534 补成本地的 Hark 令牌变成用户触发, 其余不动", () => {
  const sql = memSql();
  new CtxStore(sql);
  const row = (id: string, body: object) => sql.exec("INSERT INTO ctx_grant (id, hash, uid, body) VALUES (?, ?, ?, ?)", id, `h_${id}`, A, JSON.stringify({ id, ...body }));
  row("g1", { kind: "local", product: "hark" });
  row("g2", { kind: "local", product: "codex" });
  row("g3", {});
  const store = new CtxStore(sql);
  assert.deepEqual(["g1", "g2", "g3"].map((id) => store.grant(id)!.kind), ["cloud-user", "local", "local"]);
});

function pollCore() {
  const chats = new ChatStore(memSql());
  let n = 0;
  const core = {
    chats,
    prompts: DEFAULT_BOOK,
    rooms: { members: () => [] },
    users: { ownerId: () => "owner" },
    pipeline: { fromInput: async () => undefined },
    sockets: { toAllClients() {}, toV1Clients() {}, toEach() {}, chatSockets: () => [], toUser() {} },
    registry: { createSource: (s: object) => ({ ...s, id: `s${++n}` }), createKey: async () => ({ info: { id: `k${++n}` }, key: `secret${n}` }), saveSource() {}, deleteKey() {}, source: () => null, key: () => null },
  } as unknown as Core;
  const create = (body: unknown) => call(core, CHAT_ROUTES, ownerWho, "POST", PATH_CHAT_AGENTS.replace("{channel}", "c_demo"), body);
  return { create };
}

test("定时巡群: 名称校验同一套, 默认名按产品避开本群重名", async () => {
  const { create } = pollCore();
  assert.equal((await create({ reads: [], product: "hark", task: "看帖" })).body.agent.name, "Hark");
  assert.equal((await create({ reads: [], product: "hark", task: "看帖" })).body.agent.name, "Hark 2");
  assert.equal((await create({ reads: [], name: " 早报 ", task: "看帖" })).body.agent.name, "早报");
  for (const name of ["", " ", "字".repeat(AGENT_NAME_MAX + 1)]) assert.equal((await create({ reads: [], name })).status, 400);
});
