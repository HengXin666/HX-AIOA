import assert from "node:assert/strict";
import { test } from "node:test";
import { CloudAgentHub } from "../src/cloud-agent/plugin";
import type { Env } from "../src/env";
import { CardStore, type CardRow } from "../src/hxoa/card-store";
import { MappingStore } from "../src/hxoa/mapping";
import { memSql } from "./sql";

// #1489: 群里的 Agent 列表 (GET /chats/{channel}/ctx) 每把在读令牌都问网关归属, 开着的进度卡, hxoa 关联; 同一次唤醒里重复问不再打库, 写入后立刻读到新值

// 数打到库上的 SELECT (按表名过滤)
function counted(re: RegExp) {
  const raw = memSql();
  const box = { n: 0 };
  const sql = {
    exec: (q: string, ...b: unknown[]) => {
      if (/^\s*select/i.test(q) && re.test(q)) box.n++;
      return raw.exec(q, ...b);
    },
  } as unknown as SqlStorage;
  return { raw, sql, box };
}

const okNet = (async () => new Response(JSON.stringify({ ok: true, version: "t" }), { status: 200, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
const ENV = { TOKEN_SECRET: "s" } as unknown as Env;
const T = { gateway: "t_gateway", sent: "t_sent", delivery: "t_delivery" };

test("网关归属与地址: 同一 id 重复问只读一次库 (没有也留), 新增, 删除, 清账号后立刻读到新值", async () => {
  const { sql, box } = counted(/\bt_gateway\b/);
  const hub = new CloudAgentHub(ENV, sql, T, okNet, "u1");
  const svc = hub.of("u1");
  const gw = await svc.add({ name: "g", base: "https://gw.example", token: "tk" });
  box.n = 0;
  for (let i = 0; i < 5; i++) {
    assert.deepEqual(hub.gateway(gw.id), { u: "u1", base: "https://gw.example" });
    assert.equal(hub.ownerOf(gw.id), "u1");
    assert.equal(hub.gateway("nope"), null);
  }
  assert.equal(box.n, 2, "存在的一条 + 不存在的一条");
  const other = await svc.add({ name: "g2", base: "https://gw2.example", token: "tk" });
  assert.equal(hub.gateway(other.id)?.base, "https://gw2.example", "新增后立刻读到");
  assert.equal(hub.gateway("nope"), null);
  assert.ok(svc.remove(gw.id));
  assert.equal(hub.gateway(gw.id), null, "删了立刻读不到");
  await svc.purge();
  assert.equal(hub.gateway(other.id), null, "清账号后读不到");
});

const card = (id: string, channel: string, grant: string, created: number, done = false, agent = "a"): CardRow => ({
  id, channel, issue: 1, grant, conn: "c", tok: "t", u: "u1", created, wrote: created, dirty: false, done,
  card: { issue: 1, agent, state: done ? "done" : "working", origin: "group" },
});

test("进度卡: 按令牌读一次开着的卡, 按群在内存筛; 开卡, 换内容, 收卡, 清账号后立刻读到新值; 换实例读库与内存一致", () => {
  const { sql, raw, box } = counted(/hxoa_card\b/);
  const s = new CardStore(sql);
  s.put(card("k1", "r1", "g1", 1));
  s.put(card("k2", "r2", "g1", 2));
  box.n = 0;
  for (let i = 0; i < 5; i++) {
    assert.deepEqual(s.openIn("r1", "g1").map((c) => c.id), ["k1"]);
    assert.deepEqual(s.openIn("r2", "g1").map((c) => c.id), ["k2"]);
    assert.deepEqual(s.openIn("r1", "g2"), []);
  }
  assert.equal(box.n, 2, "每把令牌一条 (没有卡的也留)");
  s.put(card("k3", "r1", "g1", 3));
  assert.deepEqual(s.openIn("r1", "g1").map((c) => c.id), ["k3", "k1"], "开卡立刻读到, 新的在前");
  s.hold({ ...card("k3", "r1", "g1", 3), card: { issue: 1, agent: "新内容", state: "working", origin: "group" } });
  assert.equal(s.openIn("r1", "g1")[0]?.card.agent, "新内容", "只在内存的新内容照旧盖上");
  s.put(card("k1", "r1", "g1", 1, false, "换了"));
  assert.equal(s.openIn("r1", "g1")[1]?.card.agent, "换了", "换内容就地改");
  s.put(card("k3", "r1", "g1", 3, true));
  assert.deepEqual(s.openIn("r1", "g1").map((c) => c.id), ["k1"], "收卡移除");
  s.put(card("k9", "r1", "g2", 9));
  assert.deepEqual(s.openIn("r1", "g2").map((c) => c.id), ["k9"]);
  assert.equal(box.n, 2, "写入后不重读");
  const fresh = new CardStore(raw);
  for (const [ch, g] of [["r1", "g1"], ["r2", "g1"], ["r1", "g2"]] as const) assert.deepEqual(fresh.openIn(ch, g).map((c) => [c.id, c.card.agent]), s.openIn(ch, g).map((c) => [c.id, c.card.agent]), `${ch} ${g}`);
  s.purge("u1");
  assert.deepEqual(s.openIn("r1", "g1"), [], "清账号后读不到");
});

test("hxoa 关联: 按令牌留结果 (空也留), 返回副本; link, unlink, dropLink, 清账号后立刻读到新值", () => {
  const { sql, box } = counted(/hxoa_links\b/);
  const m = new MappingStore(sql);
  m.link({ grant: "g1", conn: "c", tok: "t1", ws: "w", base: "b", sealed: "" }, "u1");
  box.n = 0;
  for (let i = 0; i < 5; i++) {
    assert.deepEqual(m.linksByGrant("g1").map((l) => l.tok), ["t1"]);
    assert.deepEqual(m.linksByGrant("g2"), []);
  }
  assert.equal(box.n, 1, "整份关联读一次, 各令牌 (含空的) 都从内存取 (#1711)");
  m.linksByGrant("g1")[0]!.tok = "改了不影响";
  assert.equal(m.linksByGrant("g1")[0]?.tok, "t1", "返回的是副本");
  m.link({ grant: "g1", conn: "c", tok: "t2", ws: "w2", base: "b", sealed: "" }, "u1");
  assert.deepEqual(m.linksByGrant("g1").map((l) => l.tok).sort(), ["t1", "t2"], "加关联立刻读到");
  m.dropLink("g1", "c", "t1");
  assert.deepEqual(m.linksByGrant("g1").map((l) => l.tok), ["t2"], "删一把立刻读到");
  m.link({ grant: "g2", conn: "c", tok: "t3", ws: "w", base: "b", sealed: "" }, "u2");
  assert.equal(m.linksByGrant("g2").length, 1, "原来空的令牌加了也立刻读到");
  m.unlink("g2");
  assert.deepEqual(m.linksByGrant("g2"), []);
  m.purge("u1");
  assert.deepEqual(m.linksByGrant("g1"), [], "清账号后读不到");
});
