import assert from "node:assert/strict";
import { test } from "node:test";
import { issueOverviewToken, overviewTokenForAgent } from "../src/hxoa/overview-token";
import { T0, setup } from "./hxoa-push-harness";

// #1667: hxoad 行名只是连接令牌身份名 (agent-23), 总览令牌回应带上 连接令牌 → 接入, 客户端换成真名并按接入合并
test("总览令牌带 who: 经映射颁发的连接令牌对应到接入名; 接入没了不带, 别的接入的令牌不带", async () => {
  const t = await setup();
  t.hub.mappings.link({ grant: "g1", conn: t.conn, tok: "tokA" }, "u_pa");
  t.hub.mappings.link({ grant: "g2", conn: t.conn, tok: "tokB" }, "u_pa");
  t.hub.mappings.link({ grant: "g3", conn: "other", tok: "tokC" }, "u_pa");
  const names: Record<string, string> = { g1: "前端开发-衡昀", g3: "别处" };
  const r = await issueOverviewToken(t.hub, "u_pa", T0, (g) => names[g]);
  assert.deepEqual(r.who, { tokA: { grant: "g1", name: "前端开发-衡昀" } });
  // 不给查名字的老调用: 空表, 客户端照旧显示身份名
  assert.deepEqual((await issueOverviewToken(t.hub, "u_pa", T0)).who, {});
  const cand = { conn: t.conn, host: "本机", ws: "a1b2", name: "HX-AIOA", path: "/x", online: true };
  const list = { workspaces: [{ key: "k", name: "hx-aioa", profile: "hx-aioa", pick: cand, candidates: [cand] }], order: [], granted: true };
  assert.deepEqual((await overviewTokenForAgent(t.hub, "g9", list, T0, [], (g) => names[g])).who, { tokA: { grant: "g1", name: "前端开发-衡昀" } });
});
