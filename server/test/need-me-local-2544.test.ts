import assert from "node:assert/strict";
import { test } from "node:test";
import { needMeOfLocal } from "@hx-aioa/protocol";
import { handleCtx } from "../src/ctx/route";
import { BASE, OWNER_UID } from "./chat-core";
import { G, setup } from "./topic-core";

// #2544: 本地 Agent ctx status --blocked need_human 进 "需要我" (提问类), 带 --room 时点开去那个群, 解除后消失

async function world() {
  const t = setup();
  Object.assign(t.core.presence, { typed: () => undefined, sent: () => undefined });
  const r = await t.ctx.store.issue(OWNER_UID, { kind: "local", name: "反重力", scope: { kind: "room", channel: G }, perms: ["read", "listen", "send"] as never, ttlMs: 86_400_000 });
  t.ctx.store.join(t.ctx.store.grant(r.grant.id)!);
  const status = async (body: unknown) => {
    const url = new URL(`${BASE}/api/v1/ctx/status?format=json`);
    const res = await handleCtx(t.core, new Request(url, { method: "POST", headers: { Authorization: `Bearer ${r.token}` }, body: JSON.stringify(body) }), url);
    assert.equal(res.status, 200, await res.clone().text());
  };
  const items = () => t.ctx.store.grants(OWNER_UID).flatMap((g) => needMeOfLocal(g) ?? []);
  return { t, id: r.grant.id, status, items };
}

test("要人 + 群: 进需要我, 提问类, 标题带名字与那句话, 点开去上报的群", async () => {
  const w = await world();
  await w.status({ room: G, blocked: { reason: "need_human", detail: "要不要删旧表" } });
  const [it, ...rest] = w.items();
  assert.equal(rest.length, 0);
  assert.equal(it!.id, `a:l:${w.id}`);
  assert.equal(it!.kind, "ask");
  assert.equal(it!.title, "反重力 要人: 要不要删旧表");
  assert.equal(it!.channel, G);
  assert.ok(it!.at > 0);
});

test("再报一次不带群: 留上次的群; 解除阻塞: 不再算, 群也清掉", async () => {
  const w = await world();
  await w.status({ room: G, blocked: { reason: "need_human" } });
  await w.status({ working: { phase: "等回话" } });
  assert.equal(w.items()[0]?.channel, G);
  assert.equal(w.items()[0]?.title, "反重力 要人: 等你回话");
  await w.status({ blocked: null });
  assert.deepEqual(w.items(), []);
  assert.equal(w.t.ctx.store.grant(w.id)?.local?.blockedRoom, undefined);
});

test("别的阻塞原因 (没额度 / 没登录 / 等依赖) 不进需要我; 没带群时不给 channel", async () => {
  const w = await world();
  await w.status({ blocked: { reason: "quota" } });
  assert.deepEqual(w.items(), []);
  await w.status({ blocked: { reason: "need_human", detail: "x" } });
  assert.equal(w.items()[0]?.channel, undefined);
});
