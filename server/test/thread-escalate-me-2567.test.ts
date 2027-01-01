import assert from "node:assert/strict";
import { test } from "node:test";
import type { Principal } from "../src/core";
import { THREAD_ROUTES } from "../src/ctx/thread-api";
import { threadSchema, threadStore } from "../src/ctx/thread-store";
import { ApiFail } from "../src/http";
import type { ThreadSaid } from "@hx-aioa/protocol";
import { call, memberWho, OWNER_UID, ownerWho } from "./chat-core";
import { G, OTHER, setup, STRANGER, topicOf } from "./topic-core";

// #2567: 人在线程弹层点 "升级给我": POST /chats/{群}/threads/{id}/escalate, 原因 manual, @ 点的人自己, 与总调度第一级共用落账
const PACKET = { goal: "安卓议题卡显示证据链", acceptance: ["两端显示"], done_so_far: "", constraints: [] };
const keyWho: Principal = { owner: false, key: { id: "k1", scopes: ["read"], channels: ["*"] } as never };

async function opened() {
  const t = setup();
  threadSchema(t.sql);
  const topic = topicOf(await t.api(ownerWho, "POST", `/api/v1/chats/${G}/topics`, { title: "议题卡结构化字段" })).id;
  const a = await t.grant({ kind: "room", channel: G });
  const b = await t.grant({ kind: "room", channel: G });
  const r = await a.req("POST", `/topics/${topic}/threads`, { to: b.id, mode: "delegate", packet: PACKET });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const id = (r.body as ThreadSaid).thread.id;
  const esc = async (who: Principal, ch = G, body: unknown = { text: "我来定" }) => {
    try {
      return await call(t.core, THREAD_ROUTES, who, "POST", `/api/v1/chats/${ch}/threads/${encodeURIComponent(id)}/escalate`, body);
    } catch (e) {
      if (e instanceof ApiFail) return { status: e.status, etag: null, body: { error: e.message } as Record<string, unknown> };
      throw e;
    }
  };
  return { t, topic, id, esc };
}

test("主人点升级给我: 线程转已升级, 议题里一条 @ 自己的升级, 账本记 manual; 再点回原来那条", async () => {
  const { t, topic, id, esc } = await opened();
  const r = await esc(ownerWho);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const said = r.body as unknown as ThreadSaid;
  assert.deepEqual([said.thread.state, said.entry.kind, said.entry.from, said.entry.seq], ["escalated", "escalate", OWNER_UID, 2]);
  assert.deepEqual(said.entry.kind === "escalate" && [said.entry.why, said.entry.to, said.entry.text], ["manual", OWNER_UID, "我来定"]);
  const ev = (await t.core.store.bySeqs([said.entry.ev!]))[0]!;
  assert.deepEqual([ev.mentions, ev.topic], [[OWNER_UID], topic]);
  const ledger = threadStore(t.sql).escalations(topic, 10);
  assert.deepEqual(ledger.map((e) => [e.why, e.thread, e.to]), [["manual", id, OWNER_UID]]);

  const again = await esc(ownerWho);
  assert.equal(again.status, 200);
  assert.deepEqual([(again.body as unknown as ThreadSaid).dup, (again.body as unknown as ThreadSaid).entry.seq], [true, 2]);
  assert.equal(threadStore(t.sql).escalations(topic, 10).length, 1, "重复点不再记一条");
});

test("接入 key 403; 线程不在路径里的群 404; 已结束的线程 409", async () => {
  const { t, id, esc } = await opened();
  assert.equal((await esc(keyWho)).status, 403);
  assert.equal((await esc(ownerWho, OTHER)).status, 404);
  const s = threadStore(t.sql);
  s.put({ ...s.get(id)!, state: "accepted" });
  const done = await esc(ownerWho);
  assert.equal(done.status, 409);
  assert.match(String(done.body.error), /已结束/);
});

test("群成员 (子号) 也能升级给自己, 正文可以不带", async () => {
  const { t, id, esc } = await opened();
  t.rooms.add(G, STRANGER, "member");
  const r = await esc(memberWho(STRANGER), G, {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const said = r.body as unknown as ThreadSaid;
  assert.deepEqual(said.entry.kind === "escalate" && [said.entry.from, said.entry.to, said.entry.text], [STRANGER, STRANGER, ""]);
  assert.equal(threadStore(t.sql).get(id)!.state, "escalated");
});
