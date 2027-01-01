import assert from "node:assert/strict";
import { test } from "node:test";
import type { Envelope, StreamWelcome } from "@hx-aioa/protocol";
import { memberBacklog, ownerBacklog } from "../src/backlog";
import { HISTORY_MAX_LIMIT } from "../src/constants";
import { chatCore } from "./chat-core";

// 重连补拉 (#531): 离线期间超过 500 条时 welcome 带 trunc, 客户端据此重拉; 恰好 500 条不算截断
const CH = "家里";
const msg = (i: number, channel = CH) =>
  ({ id: `m${channel}${i}`, seq: 0, ts: i, kind: "event", source: { id: "user:u_b", name: "u_b" }, channel, by: "u_b", priority: "happening", data: { title: `第${i}条`, severity: "normal" } }) as Envelope;

function setup(n: number, other = 0) {
  const t = chatCore(["u_a", "u_b"]);
  t.rooms.add(CH, "u_a", "member", 10);
  t.rooms.add(CH, "u_b", "member", 10);
  const since = t.store.put(msg(-1)).seq; // 断线前看到的最后一条
  for (let i = 0; i < other; i++) t.store.put(msg(i, "别的群"));
  const sent = Array.from({ length: n }, (_, i) => t.store.put(msg(i)));
  return { ...t, since, sent };
}

test("离线期间 600 条: 主人补 500 条且 trunc 为真, 补的是 since 之后最早的 500 条", async () => {
  const t = setup(600);
  const b = await ownerBacklog(t.core, t.since, false);
  assert.equal(b.trunc, true);
  assert.equal(b.evs.length, HISTORY_MAX_LIMIT);
  assert.deepEqual(b.evs.map((e) => e.seq), t.sent.slice(0, HISTORY_MAX_LIMIT).map((e) => e.seq));
  const welcome: Pick<StreamWelcome, "t" | "trunc"> = { t: "welcome", ...(b.trunc ? { trunc: true } : {}) };
  assert.equal(welcome.trunc, true);
});

test("离线期间恰好 500 条: 全部补上, 不带 trunc", async () => {
  const t = setup(500);
  const b = await ownerBacklog(t.core, t.since, false);
  assert.equal(b.trunc, false);
  assert.equal(b.evs.length, 500);
});

test("子号: 只数自己所在群的, 别的群再多也不算截断; 自己群 600 条才截断", async () => {
  const quiet = setup(10, 700);
  const a = await memberBacklog(quiet.core, "u_a", quiet.since, false);
  assert.equal(a.trunc, false);
  assert.equal(a.evs.length, 10);
  assert.ok(a.evs.every((e) => e.channel === CH));
  const busy = setup(600);
  const b = await memberBacklog(busy.core, "u_a", busy.since, false);
  assert.equal(b.trunc, true);
  assert.equal(b.evs.length, HISTORY_MAX_LIMIT);
});

test("resync (墓碑已清) 走最近一批, 不带 trunc", async () => {
  const t = setup(600);
  const o = await ownerBacklog(t.core, t.since, true);
  const m = await memberBacklog(t.core, "u_a", t.since, true);
  assert.equal(o.trunc, false);
  assert.equal(m.trunc, false);
  assert.equal(o.evs.at(-1)?.seq, t.sent.at(-1)?.seq);
  assert.equal(m.evs.at(-1)?.seq, t.sent.at(-1)?.seq);
});
