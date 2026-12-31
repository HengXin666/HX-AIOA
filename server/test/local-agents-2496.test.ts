import assert from "node:assert/strict";
import { test } from "node:test";
import { PATH_LOCAL_AGENTS, localClock, type LocalAgents } from "@hx-aioa/protocol";
import { LOCAL_POOL_ROUTES } from "../src/ctx/local-pool";
import { handleCtx } from "../src/ctx/route";
import { BASE, OWNER_UID, call, memberWho, ownerWho } from "./chat-core";
import { G, STRANGER, setup } from "./topic-core";

// #2496: 账号登录的两端读人员池的本地行 (GET /api/v1/local-agents), 与 ctx agents 的 locals 同一份, 只回登录人颁发的

const HOUR = 3_600_000;

async function local(t: ReturnType<typeof setup>, uid: string, name: string) {
  const r = await t.ctx.store.issue(uid, { kind: "local", name, scope: { kind: "room", channel: G }, perms: ["read", "listen"], ttlMs: 86_400_000 });
  t.ctx.store.join(t.ctx.store.grant(r.grant.id)!);
  return r.grant.id;
}

const read = async (t: ReturnType<typeof setup>, who: Parameters<typeof call>[2]) => {
  const r = await call(t.core, LOCAL_POOL_ROUTES, who, "GET", PATH_LOCAL_AGENTS);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body as unknown as LocalAgents;
};

test("主人读本地行: 次行是 localLine 拼好的状态句 (阻塞原因与恢复时刻), 阻塞的不可派", async () => {
  const t = setup();
  const gid = await local(t, OWNER_UID, "克劳德");
  const until = Date.now() + 2 * HOUR;
  const tok = await t.ctx.store.issue(OWNER_UID, { kind: "local", name: "反重力", scope: { kind: "room", channel: G }, perms: ["read", "listen"], ttlMs: 86_400_000 });
  t.ctx.store.join(t.ctx.store.grant(tok.grant.id)!);
  const url = new URL(`${BASE}/api/v1/ctx/status?format=json`);
  const res = await handleCtx(t.core, new Request(url, { method: "POST", headers: { Authorization: `Bearer ${tok.token}` }, body: JSON.stringify({ blocked: { reason: "quota", until } }) }), url);
  assert.equal(res.status, 200, await res.clone().text());
  const d = await read(t, ownerWho);
  assert.ok(d.now > 0);
  const blocked = d.locals.find((x) => x.id === tok.grant.id);
  assert.equal(blocked?.line, `阻塞 · 没额度 · ${localClock(until)} 恢复`);
  assert.equal(blocked?.can, false);
  const idle = d.locals.find((x) => x.id === gid);
  assert.equal(idle?.line, "离线", "没有 ctx listen 长连又没报状态是 离线");
  assert.equal(idle?.kind, "local");
});

test("子号只看到自己颁发的本地令牌; 没有本地令牌回空列表", async () => {
  const t = setup();
  await local(t, OWNER_UID, "主人的 Codex");
  assert.deepEqual((await read(t, memberWho(STRANGER))).locals, []);
  const mine = await local(t, STRANGER, "子号的 Claude");
  assert.deepEqual((await read(t, memberWho(STRANGER))).locals.map((x) => x.id), [mine]);
  assert.ok(!(await read(t, ownerWho)).locals.some((x) => x.id === mine));
});
