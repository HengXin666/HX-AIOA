import assert from "node:assert/strict";
import { test } from "node:test";
import { CtxStore, type GrantReq } from "../src/ctx/store";
import { memSql } from "./sql";
import { meterWrites } from "./write-meter";

// #1982: 一次颁发里新颁的令牌末了一次 INSERT (带上批里的改动), 不再先插后改; 批里吊销的不落库; 换实例读回一样; 令牌密钥照认
const req = (name: string): GrantReq => ({ kind: "cloud-user", name, scope: { kind: "room", channel: "1" }, perms: ["read", "send"], ttlMs: 9e9, target: { gateway: "gw", agentId: name } }) as GrantReq;

test("批里新颁: 一次 INSERT, 改动都在; 换实例读回与密钥照认", async () => {
  const sql = memSql();
  const s = new CtxStore(sql);
  await s.issue("u", req("old"));
  const w = meterWrites(sql);
  let token = "";
  const id = await s.batchGrants(async () => {
    const out = await s.issue("u", req("new"));
    token = out.token;
    s.update({ ...s.grant(out.grant.id)!, workspace: true });
    await new Promise((r) => setTimeout(r, 1));
    s.update({ ...s.grant(out.grant.id)!, delivered: 1 });
    return out.grant.id;
  });
  assert.deepEqual(w.by, { ctx_grant: 1 }, "改前 INSERT 1 + UPDATE 1");
  const s2 = new CtxStore(sql);
  assert.equal(s2.grant(id)?.workspace, true);
  assert.equal(s2.grant(id)?.delivered, 1);
  assert.equal((await s2.bySecret(token, "cli"))?.id, id);
});

test("批里颁了又吊销: 不落库, 吊销照报成功", async () => {
  const sql = memSql();
  const s = new CtxStore(sql);
  await s.batchGrants(async () => {
    const { grant } = await s.issue("u", req("x"));
    assert.equal(s.revoke("u", grant.id), true);
  });
  assert.equal(sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM ctx_grant").one().n, 0);
});
