import assert from "node:assert/strict";
import { test } from "node:test";
import type { CtxGrant } from "@hx-aioa/protocol";
import { CtxStore, type GrantReq } from "../src/ctx/store";
import { memSql } from "./sql";
import { meterWrites } from "./write-meter";

// #1626: 一次接入 (dispatch-bridge) 里改令牌只改内存, 末了每把写一次行; 快照之后新颁的改了不重写快照, 唤醒按行号补读
const req = (name: string): GrantReq => ({ kind: "cloud-user", name, scope: { kind: "room", channel: "1" }, perms: ["read", "send"], ttlMs: 9e9, target: { gateway: "gw", agentId: name } }) as GrantReq;
const pick = (g: CtxGrant | null) => (g ? { name: g.name, scope: g.scope, perms: g.perms, workspace: g.workspace, delivered: g.delivered, target: g.target } : null);

// 线上一次新接: 颁令牌, 插件标工作区, 代发记对话, 插件补开权限; 中间有 await (送网关)
async function connect(s: CtxStore, name: string) {
  const { grant } = await s.issue("u", req(name));
  s.update({ ...s.grant(grant.id)!, workspace: true });
  await new Promise((r) => setTimeout(r, 1));
  s.update({ ...s.grant(grant.id)!, delivered: 1, target: { ...grant.target!, projectId: "p" } });
  s.update({ ...s.grant(grant.id)!, perms: ["read", "send", "dispatch"] });
  return grant.id;
}

test("一次新接: 令牌行 1 次 UPDATE, 不重写快照; 换实例读回一样", async () => {
  const sql = memSql();
  const s = new CtxStore(sql);
  await s.issue("u", req("old"));
  const w = meterWrites(sql);
  const id = await s.batchGrants(() => connect(s, "a"));
  // 改前: INSERT 1 + 快照 1, 三次改各 UPDATE 1 + 快照 1 (共 7 行, 不含 INSERT 6 行); #1626 后 INSERT 1 + 末了 UPDATE 1; #1982 起新颁的末了一次 INSERT
  assert.deepEqual(w.by, { ctx_grant: 1 }, "末了 INSERT 1 (带上批里的改动), 不重写快照");
  assert.deepEqual(pick(new CtxStore(sql).grant(id)), pick(s.grant(id)), "换实例按行号补读, 改的都在");
});

test("复用旧令牌 (快照里的) 改议题: 一次接入里两次改并成 1 行 + 快照 1 行; 中途吊销的不写", async () => {
  const sql = memSql();
  const s = new CtxStore(sql);
  const old = (await s.issue("u", req("old"))).grant.id;
  for (let i = 0; i < 16; i++) await s.issue("u", req(`f${i}`)); // 攒满并进快照
  const w = meterWrites(sql);
  await s.batchGrants(async () => {
    s.update({ ...s.grant(old)!, scope: { kind: "room", channel: "1", topic: 7 } });
    await Promise.resolve();
    s.update({ ...s.grant(old)!, perms: ["read", "send", "dispatch"] });
  });
  assert.deepEqual(w.by, { ctx_grant: 1, ctx_snap: 1 });
  assert.deepEqual(pick(new CtxStore(sql).grant(old)), pick(s.grant(old)));
  const gone = (await s.issue("u", req("gone"))).grant.id;
  w.reset();
  await s.batchGrants(async () => {
    s.update({ ...s.grant(gone)!, name: "改名" });
    s.revoke("u", gone);
    s.update({ name: "复活?", id: gone } as CtxGrant);
  });
  assert.equal(s.grant(gone), null, "吊销后的改不把它放回内存");
  assert.equal(new CtxStore(sql).grant(gone), null);
});

test("随机颁发, 改, 一次接入, 吊销, 换实例: 内存与新开实例读回的令牌逐把一致", async () => {
  const sql = memSql();
  let s = new CtxStore(sql);
  let seed = 9;
  const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed % n);
  const ids: string[] = [];
  for (let i = 0; i < 400; i++) {
    const op = rnd(10);
    const live = ids.filter((id) => s.grant(id));
    const id = live[rnd(Math.max(live.length, 1))];
    if (op < 3 || !id) ids.push(await (rnd(2) ? s.batchGrants(() => connect(s, `n${i}`)) : connect(s, `m${i}`)));
    else if (op < 6) s.update({ ...s.grant(id)!, name: `r${i}` });
    else if (op < 7) await s.batchGrants(async () => s.update({ ...s.grant(id)!, scope: { kind: "room", channel: "1", topic: i } }));
    else if (op < 8) s.revoke("u", id);
    else s = new CtxStore(sql);
    const other = new CtxStore(sql);
    for (const g of ids) assert.deepEqual(pick(other.grant(g)), pick(s.grant(g)), `第 ${i} 步 ${g}`);
  }
});
