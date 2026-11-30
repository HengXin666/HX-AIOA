import assert from "node:assert/strict";
import { test } from "node:test";
import { GhHub } from "../src/gh/hub";
import { memSql } from "./sql";

// #200: GitHub 授权按账号独享: 令牌, 仓库规则, Agent 开关, 操作记录各存各的; 旧的单份数据归主人
const OWNER = "u-owner";
const A = "u-a";
const B = "u-b";
const env = { TOKEN_SECRET: "s" } as never;
const secret = (login: string) => ({ login, kind: "pat" as const, since: 1, token: `sealed-${login}` });

test("迁移: #200 前的 gh 表整表归主人, 旧表删掉, 只跑一次", () => {
  const sql = memSql();
  sql.exec("CREATE TABLE gh (k TEXT PRIMARY KEY, v TEXT NOT NULL)");
  sql.exec("INSERT INTO gh (k, v) VALUES ('auth', ?), ('rules', ?)", JSON.stringify(secret("boss")), JSON.stringify({ public: true }));
  const hub = new GhHub(env, sql, OWNER);
  assert.equal(hub.of(OWNER).auth()?.login, "boss");
  assert.deepEqual(hub.of(OWNER).store.rules(), { public: true });
  assert.equal(hub.of(A).auth(), undefined, "子号没有继承主人的授权");
  assert.equal(sql.exec("SELECT 1 FROM pragma_table_info('gh') LIMIT 1").toArray().length, 0, "旧表删了");
  assert.deepEqual(new GhHub(env, sql, OWNER).authed(), [OWNER], "再建一次不重复搬");
});

test("主人, 子号 A, 子号 B 的令牌与规则互不可见; authed 只列授权了的账号", () => {
  const hub = new GhHub(env, memSql(), OWNER);
  hub.of(A).store.setSecret(secret("alice"));
  hub.of(A).store.setRules({ repos: ["alice/x"] });
  hub.of(B).store.setRules({ private: true });
  assert.equal(hub.of(A).auth()?.login, "alice");
  assert.equal(hub.of(B).auth(), undefined);
  assert.equal(hub.of(OWNER).auth(), undefined);
  assert.deepEqual(hub.of(A).store.rules(), { repos: ["alice/x"] });
  assert.deepEqual(hub.of(B).store.rules(), { private: true });
  assert.deepEqual(hub.of(OWNER).store.rules(), {});
  assert.deepEqual(hub.authed(), [A]);
  hub.of(A).store.log({ ts: 1, by: "alice", op: "建 issue", repo: "alice/x", ok: true });
  assert.equal(hub.of(B).store.ops().length, 0, "操作记录也分开");
  assert.equal(hub.purge(A) > 0, true);
  assert.equal(hub.of(A).auth(), undefined, "清除只清自己的");
  assert.deepEqual(hub.of(B).store.rules(), { private: true });
});

test("canUse: 账号本人用自己的; 不能拿别人的授权; key 用建它的账号的开关", () => {
  const hub = new GhHub(env, memSql(), OWNER);
  const core = { users: { ownerId: () => OWNER }, chats: { byKey: () => null }, plugins: { list: () => [] } } as never;
  const member = (id: string) => ({ owner: false, key: { id: `m-${id}`, userId: id, scopes: [] }, member: { user: { id, role: "member" } } }) as never;
  const agentKey = { owner: false, key: { id: "k1", userId: "owner", scopes: [], channels: [] } } as never;
  assert.ok(hub.of(A).canUse(core, member(A)));
  assert.ok(!hub.of(B).canUse(core, member(A)), "A 不能用 B 的");
  assert.ok(!hub.of(A).canUse(core, { owner: true } as never), "主人也不能用 A 的");
  assert.ok(hub.of(OWNER).canUse(core, { owner: true } as never));
  assert.ok(!hub.of(OWNER).canUse(core, agentKey), "没声明依赖, 没打开开关");
  hub.of(OWNER).store.setGrant("k1", true);
  assert.ok(hub.of(OWNER).canUse(core, agentKey), "主人建的 Agent 用主人的开关与令牌");
  assert.ok(!hub.of(A).canUse(core, agentKey), "不会落到别的账号上");
  assert.deepEqual(hub.of(A).agents({ ...(core as object), chats: { chats: () => [{ channel: "c", agents: [{ keyId: "k1", name: "n" }] }] } } as never), [], "子号没有群 Agent");
});
