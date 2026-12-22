import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_TOKEN_PREFIX, type CtxScope, type Project } from "@hx-aioa/protocol";
import { mintSecret } from "../src/auth";
import { CtxService } from "../src/ctx/service";
import { CtxStore, type GrantReq } from "../src/ctx/store";
import { handleCtx } from "../src/ctx/route";
import { BASE, OWNER_UID, chatCore } from "./chat-core";
import { memSql } from "./sql";

const DAY = 86_400_000;
const ROOM: CtxScope = { kind: "room", channel: "1001" };
const req = (name: string, ttlMs = 90 * DAY, scope: CtxScope = ROOM): GrantReq => ({ kind: "local", name, scope, perms: ["read", "send"], ttlMs });

// 记下每条碰到 ctx_grant 的读语句 (#1043: 读令牌应该只在唤醒后第一次整表读)
function spy(sql: SqlStorage) {
  const reads: string[] = [];
  const wrapped = { exec: (q: string, ...b: unknown[]) => (/ctx_grant/.test(q) && /^\s*select/i.test(q) && reads.push(q), sql.exec(q, ...b)) } as unknown as SqlStorage;
  return { sql: wrapped, reads };
}

test("令牌常驻内存: 颁发, 改, 吊销, 过期后 live 与按 id / hash / 群查都对", async () => {
  const s = new CtxStore(memSql());
  const now = 1_000_000;
  const a = await s.issue("u1", req("A"), now);
  const b = await s.issue("u2", req("B", DAY, { kind: "project", id: "j:a" }), now);
  assert.deepEqual(s.live(now).map((g) => g.name).sort(), ["A", "B"]);
  assert.deepEqual(s.grants("u1").map((g) => g.name), ["A"]);
  assert.deepEqual(s.roomGrants("1001").map((g) => g.name), ["A"]);
  assert.equal((await s.bySecret(a.token, null, now))?.name, "A");

  s.update({ ...s.grant(a.grant.id)!, name: "A2" });
  assert.equal(s.grant(a.grant.id)?.name, "A2");
  assert.equal(s.live(now).find((g) => g.id === a.grant.id)?.name, "A2");

  assert.deepEqual(s.live(now + 2 * DAY).map((g) => g.name), ["A2"], "过期的不在 live");
  assert.deepEqual(s.expired(now + 2 * DAY).map((g) => g.name), ["B"]);
  assert.equal(await s.bySecret(b.token, null, now + 2 * DAY), null);

  const fresh = await mintSecret(CTX_TOKEN_PREFIX);
  s.rekey({ ...s.grant(a.grant.id)!, name: "A3" }, fresh.hash);
  assert.equal(await s.bySecret(a.token, null, now), null, "重置后旧明文失效");
  assert.equal((await s.bySecret(fresh.secret, null, now))?.name, "A3");

  assert.equal(s.revoke("u1", a.grant.id), true);
  assert.equal(s.grant(a.grant.id), null);
  assert.equal(await s.bySecret(fresh.secret, null, now), null);
  assert.deepEqual(s.live(now).map((g) => g.name), ["B"]);

  assert.equal(s.prune(now + 2 * DAY), 1);
  assert.deepEqual(s.live(now), []);
  assert.equal(s.grant(b.grant.id), null);
});

test("改拿到的授权不影响存着的; 新开的 store 读回同样的数据", async () => {
  const sql = memSql();
  const s = new CtxStore(sql);
  const a = await s.issue("u1", req("A"));
  const got = s.grant(a.grant.id)!;
  got.name = "改了没存";
  got.perms.push("listen");
  assert.equal(s.grant(a.grant.id)?.name, "A");
  assert.deepEqual(s.live()[0]?.perms, ["read", "send"]);
  s.join(got);
  assert.ok(s.grant(a.grant.id)?.joined, "join 写进去");
  assert.deepEqual(new CtxStore(sql).grant(a.grant.id), s.grant(a.grant.id));
});

test("读令牌不查库: 唤醒后整表读一次, 之后 live / grant / bySecret / 颁发都不再读 ctx_grant", async () => {
  const base = memSql();
  await new CtxStore(base).issue("u1", req("旧"));
  const { sql, reads } = spy(base);
  const s = new CtxStore(sql);
  assert.deepEqual(reads, [], "开库不扫令牌表");
  s.live();
  assert.equal(reads.length, 1);
  const a = await s.issue("u1", req("A"));
  s.live();
  s.grants("u1");
  s.roomGrants("1001");
  s.grant(a.grant.id);
  await s.bySecret(a.token, "cli");
  s.update({ ...s.grant(a.grant.id)!, name: "A2" });
  assert.equal(reads.length, 1);
});

test("一次性迁移: 第二次开库不再跑", () => {
  const sql = memSql();
  new CtxStore(sql);
  sql.exec("INSERT INTO ctx_grant (id, hash, uid, body) VALUES ('old', 'h_old', 'u', ?)", JSON.stringify({ id: "old", uid: "u", name: "旧" }));
  const { sql: watched, reads } = spy(sql);
  const s = new CtxStore(watched);
  assert.deepEqual(reads, []);
  assert.equal(s.grant("old")?.kind, undefined, "标记已在, 迁移不重扫");
});

test("外接令牌发言与处理中不读令牌表", async () => {
  const t = chatCore(["u_in"]);
  const { sql, reads } = spy(t.sql);
  const ctx = new CtxService(sql, null, () => t.core);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: "w", name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  t.projects.joinWorkspace("w", "u_in", "member");
  t.projects.ensureProject({ id: "j:a", workspace: "w", name: "j:a", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 } satisfies Project);
  t.projects.place("1001", "j:a", 0);
  const g = await ctx.store.issue("u_in", req("Codex"));
  const call = async (path: string, body: unknown) => {
    const url = new URL(BASE + "/api/v1/ctx" + path);
    return (await handleCtx(t.core, new Request(url, { method: "POST", headers: { Authorization: `Bearer ${g.token}` }, body: JSON.stringify(body) }), url)).status;
  };
  assert.equal(await call("/send", { room: "1001", text: "第一句" }), 200);
  reads.length = 0;
  assert.equal(await call("/send", { room: "1001", text: "第二句" }), 200);
  assert.equal(await call("/working", { room: "1001" }), 200);
  assert.deepEqual(reads, []);
});
