import assert from "node:assert/strict";
import { test } from "node:test";
import { type MsgPin, MSG_PIN_MAX } from "@hx-aioa/protocol";
import { CHAT_META_ROUTES } from "../src/api-chat-meta";
import type { Core, Principal } from "../src/core";
import { ApiFail } from "../src/http";
import { MSG_PIN_ROUTES } from "../src/msg-pin/api";
import { OWNER_UID, call, chatCore, memberWho, ownerWho, said } from "./chat-core";

// 群内消息置顶 (#1033 片7): 置顶 / 取消 / 列表, 幂等, 判权走切点 msg.pin.allow, 与群置顶偏好 pinned 互不影响
const CH = "开发群";
const ROUTES = [...MSG_PIN_ROUTES, ...CHAT_META_ROUTES];
const list = `/api/v1/chats/${encodeURIComponent(CH)}/msg-pins`;
const one = (seq: number) => `${list}/${seq}`;
const seqs = (r: { body: Record<string, unknown> }) => (r.body.pins as MsgPin[]).map((p) => p.seq);
const pinFrames = (frames: Record<string, unknown>[]) => frames.filter((f) => f.t === "msg_pins");

async function req(core: Core, w: Principal, method: string, p: string, body?: unknown) {
  try {
    return await call(core, ROUTES, w, method, p, body);
  } catch (e) {
    if (e instanceof ApiFail) return { status: e.status, etag: null, body: { error: e.message, code: e.code } as Record<string, unknown> };
    throw e;
  }
}

function room() {
  const t = chatCore(["u_admin", "u_mem", "u_out"]);
  t.rooms.add(CH, "u_admin", "admin");
  t.rooms.add(CH, "u_mem", "member");
  const a = said(t.store, CH, "第一条");
  const b = said(t.store, CH, "第二条");
  return { ...t, a: a.seq, b: b.seq };
}

test("置顶 / 列表 / 取消: 群主与管理员能置顶, 列表新的在前带摘要与置顶人", async () => {
  const t = room();
  const r1 = await req(t.core, ownerWho, "PUT", one(t.a));
  assert.equal(r1.status, 200, JSON.stringify(r1.body));
  assert.equal(r1.body.pinned, true);
  assert.equal(r1.body.changed, true);
  const r2 = await req(t.core, memberWho("u_admin"), "PUT", one(t.b));
  assert.deepEqual(seqs(r2), [t.b, t.a]);
  const got = await req(t.core, memberWho("u_mem"), "GET", list);
  assert.equal(got.status, 200);
  const pins = got.body.pins as MsgPin[];
  assert.deepEqual(pins.map((p) => [p.seq, p.by.id, p.msg.text]), [
    [t.b, "u_admin", "第二条"],
    [t.a, OWNER_UID, "第一条"],
  ]);
  const off = await req(t.core, memberWho("u_admin"), "DELETE", one(t.a));
  assert.equal(off.status, 200);
  assert.equal(off.body.pinned, false);
  assert.deepEqual(seqs(off), [t.b]);
});

test("幂等: 重复置顶, 取消没置顶的都回 200 changed=false, 不写库不推帧", async () => {
  const t = room();
  const wm = t.connect({ uid: "u_mem", member: true });
  await req(t.core, ownerWho, "PUT", one(t.a));
  const again = await req(t.core, ownerWho, "PUT", one(t.a));
  assert.equal(again.status, 200);
  assert.equal(again.body.changed, false);
  assert.deepEqual(seqs(again), [t.a]);
  const none = await req(t.core, ownerWho, "DELETE", one(t.b));
  assert.equal(none.status, 200);
  assert.equal(none.body.changed, false);
  assert.deepEqual(seqs(none), [t.a]);
  const frames = pinFrames(wm.frames);
  assert.equal(frames.length, 1);
  assert.deepEqual((frames[0]!.pins as MsgPin[]).map((p) => p.seq), [t.a]);
  assert.equal(frames[0]!.channel, CH);
});

test("越权: 普通成员与只读 key 置顶 / 取消 403, 群外 404; 成员能看列表", async () => {
  const t = room();
  await req(t.core, ownerWho, "PUT", one(t.a));
  const mem = await req(t.core, memberWho("u_mem"), "PUT", one(t.b));
  assert.equal(mem.status, 403);
  assert.match(String(mem.body.error), /只有群主和管理员能置顶消息/);
  assert.equal((await req(t.core, memberWho("u_mem"), "DELETE", one(t.a))).status, 403);
  assert.equal((await req(t.core, memberWho("u_out"), "PUT", one(t.b))).status, 404);
  assert.equal((await req(t.core, memberWho("u_out"), "GET", list)).status, 404);
  const reader: Principal = { owner: false, key: { id: "k1", name: "只读", scopes: ["events:read"], channels: ["*"] } as never };
  assert.equal((await req(t.core, reader, "GET", list)).status, 200);
  assert.equal((await req(t.core, reader, "PUT", one(t.b))).status, 403);
  const sender: Principal = { owner: false, key: { id: "k2", name: "Agent", scopes: ["events:read", "messages:send"], channels: [CH] } as never };
  Object.assign(t.core, { registry: { source: () => null } });
  assert.equal((await req(t.core, sender, "PUT", one(t.b))).status, 403);
  assert.deepEqual(seqs(await req(t.core, memberWho("u_mem"), "GET", list)), [t.a]);
});

test("消息不在这个群 / 不存在 404, 坏 seq 400, 撤回的不能置顶且从列表消失", async () => {
  const t = room();
  const other = said(t.store, "别的群", "隔壁");
  assert.equal((await req(t.core, ownerWho, "PUT", one(other.seq))).status, 404);
  assert.equal((await req(t.core, ownerWho, "PUT", one(99_999))).status, 404);
  assert.equal((await req(t.core, ownerWho, "PUT", `${list}/abc`)).status, 400);
  await req(t.core, ownerWho, "PUT", one(t.a));
  const ev = t.store.bySeq(t.a)!;
  t.store.rewrite({ ...ev, deleted: { mode: "recall", at: 2, seq: ev.seq } } as never);
  assert.deepEqual(seqs(await req(t.core, ownerWho, "GET", list)), []);
  assert.equal((await req(t.core, ownerWho, "PUT", one(t.a))).status, 400);
  assert.equal((await req(t.core, ownerWho, "DELETE", one(t.a))).body.changed, true);
});

test("上限: 一个群最多置顶 MSG_PIN_MAX 条, 已置顶的再置顶不算超", async () => {
  const t = room();
  const all = Array.from({ length: MSG_PIN_MAX }, (_, i) => said(t.store, CH, `m${i}`).seq);
  for (const s of all) assert.equal((await req(t.core, ownerWho, "PUT", one(s))).status, 200);
  assert.equal((await req(t.core, ownerWho, "PUT", one(t.a))).status, 400);
  assert.equal((await req(t.core, ownerWho, "PUT", one(all[0]!))).status, 200);
});

test("与群置顶偏好 pinned 分开: 置顶消息不改群资料的 pinned", async () => {
  const t = room();
  await req(t.core, ownerWho, "PUT", one(t.a));
  assert.equal(t.chats.chat(CH)?.pinned, undefined);
  assert.equal(t.rooms.member(CH, "u_mem")?.prefs.pinned, undefined);
});

test("切点 msg.pin.allow 能放宽 (成员也能置顶) 也能收紧; msg.pin.list 能过滤", async () => {
  const t = room();
  const aspects = (point: string) =>
    point === "msg.pin.allow"
      ? [{ plugin: "p.open", run: async (x: { actor: { id: string } }, next: () => Promise<unknown>) => (x.actor.id === "u_mem" ? { allow: true } : x.actor.id === "u_admin" ? { allow: false, reason: "插件不让" } : next()) }]
      : point === "msg.pin.list"
        ? [{ plugin: "p.hide", run: async (x: { viewer: string; pins: MsgPin[] }, next: () => Promise<{ pins: MsgPin[] }>) => (x.viewer === "u_admin" ? { pins: [] } : next()) }]
        : [];
  Object.assign(t.core, { l2a: { aspects } });
  assert.equal((await req(t.core, memberWho("u_mem"), "PUT", one(t.a))).status, 200);
  const denied = await req(t.core, memberWho("u_admin"), "PUT", one(t.b));
  assert.equal(denied.status, 403);
  assert.equal(denied.body.error, "插件不让");
  assert.deepEqual(seqs(await req(t.core, memberWho("u_admin"), "GET", list)), []);
  assert.deepEqual(seqs(await req(t.core, ownerWho, "GET", list)), [t.a]);
});
