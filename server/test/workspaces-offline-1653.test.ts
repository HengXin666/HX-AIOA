import assert from "node:assert/strict";
import { test } from "node:test";
import { BINDS, LOCAL, SPACES, setup } from "./hxoa-logical-setup";

// #1653: 列工作区时, 外接令牌在一台离线机器上留有连接令牌, Hub 不再向那台发补标 (线上 hx-arch 离线, 每次在 DO 里干等 20 秒)
test("#1653 离线那台不补标, 列表与登录照旧; 回来读到状态后老令牌照旧补标", async () => {
  const t = await setup(SPACES, BINDS);
  const g = await t.issue();
  t.directAll(g.grant.id);
  const sent: string[] = [];
  const net = t.net;
  Object.assign(t.hub as object, {
    net: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const u = new URL(String(input));
      if ((init?.method ?? "GET") !== "GET") sent.push(`${init?.method} ${u.origin}${u.pathname}`);
      return net(input, init);
    }) as typeof fetch,
  });
  (t.hub as unknown as { accts: Map<string, unknown> }).accts.clear();
  const first = await t.list(g.token);
  assert.equal(first.status, 200);
  const local = [...t.f.live].filter(([, v]) => v.host === LOCAL).map(([id]) => id);
  assert.ok(local.length > 0, "本机上颁过连接令牌");

  t.f.down.add(LOCAL);
  sent.length = 0;
  const off = await t.list(g.token);
  assert.equal(off.status, 200);
  assert.ok(off.body.workspaces.some((w) => w.login), "VPS 上的登录照给");
  assert.deepEqual(sent.filter((s) => s.includes(LOCAL)), [], "不向离线那台发写请求");
  sent.length = 0;
  await t.list(g.token);
  assert.deepEqual(sent, [], "稳态再列一次: Hub 一个写请求都不发");

  t.f.down.delete(LOCAL);
  for (const id of local) t.f.live.get(id)!.temp = false;
  await t.list(g.token);
  assert.ok(local.every((id) => t.f.live.get(id)?.temp), "回来读到状态: 老令牌照旧补标");
});
