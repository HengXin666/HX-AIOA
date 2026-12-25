import assert from "node:assert/strict";
import { test } from "node:test";
import { handleCtx } from "../src/ctx/route";
import { CtxStore } from "../src/ctx/store";
import { BASE, OWNER_UID } from "./chat-core";
import { G, setup } from "./topic-core";

// #1545: 令牌第一次用 (任意 /ctx 请求) 原来三写令牌行两写快照, 改成一次写行; 冷实例仍看到 joined 与头像, 不重复接入

type T = ReturnType<typeof setup>;
const ME = new URL(`${BASE}/api/v1/ctx/me?format=json`);

function writes(t: T) {
  const orig = t.sql.exec.bind(t.sql);
  const log: string[] = [];
  (t.sql as { exec: unknown }).exec = (q: string, ...b: unknown[]) => {
    const c = orig(q, ...b);
    if (/^(UPDATE|INSERT|DELETE)/.test(q) && /ctx_grant|ctx_snap/.test(q)) for (let i = 0; i < c.rowsWritten; i++) log.push(q.slice(0, 40));
    return c;
  };
  return { take: () => log.splice(0), stop: () => ((t.sql as { exec: unknown }).exec = orig) };
}

async function fresh(t: T) {
  const r = await t.ctx.store.issue(OWNER_UID, { kind: "local", name: "助手", scope: { kind: "room", channel: G }, perms: ["read"], ttlMs: 86_400_000 });
  const call = () => handleCtx(t.core, new Request(ME, { headers: { Authorization: `Bearer ${r.token}` } }), ME);
  return { ...r, call };
}

test("新令牌第一次请求只写一行令牌行, 不写快照; 第二次 0 写; 内存里 joined 与头像都在", async () => {
  const t = setup();
  const g = await fresh(t);
  const w = writes(t);
  assert.equal((await g.call()).status, 200);
  assert.deepEqual(w.take(), ["UPDATE ctx_grant SET body = ? WHERE id ="]);
  assert.equal((await g.call()).status, 200);
  assert.deepEqual(w.take(), []);
  w.stop();
  const mem = t.ctx.store.grant(g.grant.id)!;
  assert.ok(mem.joined && mem.faceSeed && mem.used);
});

test("冷实例 (同库新 CtxStore): 快照里没有 joined 也按主键对库拿到 joined 与头像, 再请求不重复接入", async () => {
  const t = setup();
  const g = await fresh(t);
  await g.call();
  const row = JSON.parse(t.sql.exec<{ body: string }>("SELECT body FROM ctx_grant WHERE id = ?", g.grant.id).one().body);
  assert.ok(row.joined && row.faceSeed && row.used, "令牌行带上 joined, 头像, used");
  const cold = new CtxStore(t.sql);
  const back = await cold.bySecret(g.token, null);
  assert.equal(back?.joined, row.joined);
  assert.equal(back?.faceSeed, row.faceSeed);
  assert.equal(cold.claim(back!), false, "已接入过不再 claim");
});

test("这次请求里快照恰好按小时重写过 (带着 used 没 joined): joinedSave 会再重写快照, 冷实例直接从快照看到 joined", async () => {
  const t = setup();
  const g = await fresh(t);
  (t.ctx.store as unknown as { mem: { snapAt: number } }).mem.snapAt = 0; // 让 bySecret 这次就按小时并快照
  await g.call();
  const snap = JSON.parse(t.sql.exec<{ v: string }>("SELECT v FROM ctx_snap WHERE k = 'grants'").one().v) as { rows: [string, { id: string; joined?: number; used?: number }][] };
  const mine = snap.rows.find(([, x]) => x.id === g.grant.id)![1];
  assert.ok(mine.used && mine.joined, "快照里有 used 就必须有 joined");
});

test("并发的两个第一次请求只接入一次", async () => {
  const t = setup();
  const g = await fresh(t);
  const w = writes(t);
  await Promise.all([g.call(), g.call()]);
  assert.equal(w.take().filter((q) => q.startsWith("UPDATE ctx_grant")).length, 1);
  w.stop();
});
