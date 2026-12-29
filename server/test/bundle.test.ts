import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_BUNDLE, parseClientFrame, type Envelope, type SendFrame } from "@hx-aioa/protocol";
import { BUNDLE_ROUTES } from "../src/api-bundle";
import { chatInput } from "../src/chat";
import { chatSend } from "../src/chat-send";
import { PROTO_V1 } from "../src/constants";
import { EventStore } from "../src/store";
import { memSql } from "./sql";
import type { Attachment } from "../src/sockets";
import { OWNER_UID, call, chatCore, memberWho, ownerWho, said } from "./chat-core";

const send = (extra: Record<string, unknown>) => parseClientFrame(JSON.stringify({ t: "send", cid: "c1", body: { kind: "text", text: "看看" }, ...extra })) as SendFrame;

test("send 帧解析: mentions 去重, bundle 最多 100 条, file 也带上", () => {
  const f = send({ mentions: ["u_a", "u_a", "agent:k1", 3], bundle: { from: "张三和李四", seqs: [3, 1, 3] }, file: "f1" });
  assert.deepEqual(f.mentions, ["u_a", "agent:k1"]);
  assert.deepEqual(f.bundle, { from: "张三和李四", seqs: [3, 1] });
  assert.equal(f.file, "f1");
  assert.equal(send({ bundle: { from: "x", seqs: Array.from({ length: MAX_BUNDLE + 1 }, (_, i) => i + 1) } }).bundle, undefined);
});

test("合并转发: 卡片带条数, refs, 前 4 条摘要 (截 60 字); 撤回的不算 (#132)", async () => {
  const t = chatCore();
  const seqs = [1, 2, 3, 4, 5].map((i) => said(t.store, "g", `第 ${i} 条 ${"长".repeat(80)}`).seq);
  const gone = said(t.store, "g", "撤回了");
  t.store.put({ ...gone, seq: 0, deleted: { mode: "recall", at: 1, seq: gone.seq } } as Envelope);
  const input = await chatInput(t.store, send({ channel: "g2", bundle: { from: "家里", seqs: [...seqs, gone.seq] } }));
  assert.ok(typeof input !== "string" && input.kind === "event");
  const data = input.data as { title: string; bundle: { count: number; refs: number[]; head: { src: string; text: string }[] } };
  assert.equal(data.title, "[聊天记录] 家里");
  assert.equal(data.bundle.count, 5);
  assert.deepEqual(data.bundle.refs, seqs);
  assert.equal(data.bundle.head.length, 4);
  assert.equal(data.bundle.head[0]?.src, "张三");
  assert.equal(data.bundle.head[0]?.text.length, 60);
});

test("子号只能合并 / 转发自己所在群的消息; 都看不到时报错", async () => {
  const t = chatCore(["u_a"]);
  t.rooms.add("g", "u_a", "member");
  const mine = said(t.store, "g", "群里的").seq;
  const secret = said(t.store, "私密", "主人自己的").seq;
  const canSee = (ev: Envelope) => !!t.rooms.member(ev.channel ?? "", "u_a");
  const input = await chatInput(t.store, send({ channel: "g", bundle: { from: "x", seqs: [mine, secret] } }), canSee);
  assert.ok(typeof input !== "string");
  assert.deepEqual((input.data as { bundle: { refs: number[] } }).bundle.refs, [mine]);
  assert.equal(await chatInput(t.store, send({ channel: "g", bundle: { from: "x", seqs: [secret] } }), canSee), "合并转发的消息都不存在");
  assert.equal(await chatInput(t.store, send({ channel: "g", fwd: secret }), canSee), "被转发的消息不存在");
});

test("批量取消息: 最多 100 条, 子号只拿得到自己群的, 撤回的不返回 (#132)", async () => {
  const t = chatCore(["u_a"]);
  t.rooms.add("g", "u_a", "member");
  const a = said(t.store, "g", "一").seq;
  const b = said(t.store, "别的群", "二").seq;
  const all = await call(t.core, BUNDLE_ROUTES, ownerWho, "GET", `/api/v1/events/seq?seqs=${a},${b},999`);
  assert.deepEqual((all.body.events as Envelope[]).map((e) => e.seq), [a, b]);
  const mine = await call(t.core, BUNDLE_ROUTES, memberWho("u_a"), "GET", `/api/v1/events/seq?seqs=${b},${a}`);
  assert.deepEqual((mine.body.events as Envelope[]).map((e) => e.seq), [a]);
  assert.equal((await call(t.core, BUNDLE_ROUTES, ownerWho, "GET", "/api/v1/events/seq?seqs=1,x")).status, 400);
  const many = Array.from({ length: MAX_BUNDLE + 1 }, (_, i) => i + 1).join(",");
  assert.equal((await call(t.core, BUNDLE_ROUTES, ownerWho, "GET", `/api/v1/events/seq?seqs=${many}`)).status, 400);
});

test("引用的卡换了新 seq (落定 / 回执并卡): 按旧 seq 与带 id 都取到当前版; 别的群的 id 照样按读权限过滤 (#2143)", async () => {
  const t = chatCore(["u_a"]);
  t.rooms.add("g", "u_a", "member");
  const card = said(t.store, "g", "进行中");
  const now = t.store.put({ ...card, seq: 0, data: { title: "落定了", severity: "normal" } } as Envelope);
  assert.ok(now.seq > card.seq);
  const old = await call(t.core, BUNDLE_ROUTES, memberWho("u_a"), "GET", `/api/v1/events/seq?seqs=${card.seq}`);
  assert.deepEqual((old.body.events as Envelope[]).map((e) => [e.id, e.seq]), [[card.id, now.seq]], "换号后按旧号也给当前版 (#29530)");
  const byId = await call(t.core, BUNDLE_ROUTES, memberWho("u_a"), "GET", `/api/v1/events/seq?seqs=${card.seq}&id=${encodeURIComponent(card.id)}`);
  assert.deepEqual((byId.body.events as Envelope[]).map((e) => [e.id, e.seq, (e.data as { title: string }).title]), [[card.id, now.seq, "落定了"]]);
  const secret = said(t.store, "私密", "主人自己的");
  const denied = await call(t.core, BUNDLE_ROUTES, memberWho("u_a"), "GET", `/api/v1/events/seq?seqs=${secret.seq}&id=${encodeURIComponent(secret.id)}`);
  assert.deepEqual(denied.body.events, []);
  const gone = t.store.put({ ...now, seq: 0, deleted: { mode: "recall", at: 1, seq: now.seq } } as Envelope);
  const recalled = await call(t.core, BUNDLE_ROUTES, memberWho("u_a"), "GET", `/api/v1/events/seq?seqs=${card.seq}&id=${encodeURIComponent(gone.id)}`);
  assert.deepEqual(recalled.body.events, []);
});

test("只记 seq 的定位 (待办来源, 知识库引用, 带 seq 的地址): 换过几次号按任一旧号取到当前版, 同一条只给一次, 撤回的照样不给 (#29530)", async () => {
  const t = chatCore(["u_a"]);
  t.rooms.add("g", "u_a", "member");
  const card = said(t.store, "g", "开张");
  const mid = t.store.put({ ...card, seq: 0, data: { title: "落定", severity: "normal" } } as Envelope);
  const last = t.store.put({ ...mid, seq: 0, data: { title: "回执并卡", severity: "normal" } } as Envelope);
  const other = said(t.store, "g", "旁边一条");
  const got = await call(t.core, BUNDLE_ROUTES, memberWho("u_a"), "GET", `/api/v1/events/seq?seqs=${card.seq},${mid.seq},${last.seq},${other.seq}`);
  assert.deepEqual((got.body.events as Envelope[]).map((e) => [e.id, e.seq]), [[card.id, last.seq], [other.id, other.seq]]);
  assert.deepEqual(t.store.bySeqs([card.seq]).map((e) => (e.data as { title: string }).title), ["回执并卡"]);
  t.store.put({ ...last, seq: 0, deleted: { mode: "recall", at: 1, seq: last.seq } } as Envelope);
  const gone = await call(t.core, BUNDLE_ROUTES, memberWho("u_a"), "GET", `/api/v1/events/seq?seqs=${card.seq}`);
  assert.deepEqual(gone.body.events, []);
});

test("@ 提醒: 发出的消息带 mentions, 群里人收到的 ev 里也有 (#131)", async () => {
  const t = chatCore(["u_a"]);
  t.rooms.add("g", "u_a", "member");
  const a = t.connect({ uid: "u_a", member: true });
  const me = t.connect({ uid: OWNER_UID });
  await chatSend(t.core, me, { device: "d", proto: PROTO_V1, role: "client", uid: OWNER_UID } as Attachment, send({ channel: "g", mentions: ["u_a", "agent:k1"] }), null);
  const ev = (a.frames.find((f) => f.t === "ev") as { ev: Envelope }).ev;
  assert.deepEqual(ev.mentions, ["u_a", "agent:k1"]);
  assert.equal(t.store.bySeq(ev.seq)?.mentions?.length, 2);
  assert.equal(me.frames.find((f) => f.t === "sent")?.seq, ev.seq);
});

test("发送超时重发同一个 cid: 不重复落库, 回原来那条的 sent; 别人或别的群同 cid 照常发", async () => {
  const t = chatCore(["u_a"]);
  t.rooms.add("g", "u_a", "member");
  t.rooms.add("h", "u_a", "member");
  const me = t.connect({ uid: OWNER_UID });
  const att = { device: "d", proto: PROTO_V1, role: "client", uid: OWNER_UID } as Attachment;
  const head = t.store.head();
  await chatSend(t.core, me, att, send({ channel: "g" }), null);
  await chatSend(t.core, me, att, send({ channel: "g" }), null);
  const sent = me.frames.filter((f) => f.t === "sent");
  assert.equal(sent.length, 2);
  assert.equal(sent[0]!.seq, sent[1]!.seq);
  assert.equal(t.store.since(head, 10).length, 1);
  await chatSend(t.core, me, att, send({ channel: "h" }), null);
  const a = t.connect({ uid: "u_a", member: true });
  await chatSend(t.core, a, { device: "da", proto: PROTO_V1, role: "client", uid: "u_a", member: true } as Attachment, send({ channel: "g" }), null);
  assert.equal(t.store.since(head, 10).length, 3);
});

test("cid 去重落库 (#330): 中间隔了 300 条以上, 同 cid 重发仍回原来那条", async () => {
  const t = chatCore();
  const me = t.connect({ uid: OWNER_UID });
  const att = { device: "d", proto: PROTO_V1, role: "client", uid: OWNER_UID } as Attachment;
  const head = t.store.head();
  await chatSend(t.core, me, att, send({ channel: "g" }), null);
  for (let i = 0; i < 310; i++) said(t.store, "h", `填充 ${i}`);
  await chatSend(t.core, me, att, send({ channel: "g" }), null);
  const sent = me.frames.filter((f) => f.t === "sent");
  assert.equal(sent[0]!.seq, sent[1]!.seq);
  assert.equal(t.store.since(head, 1000).filter((ev) => ev.channel === "g").length, 1);
});

test("cid 列迁移 (#330): 旧库补列, 最近的消息回填 cid, DO 重建后按 cid 查到", async () => {
  const sql = memSql();
  sql.exec("CREATE TABLE ev (seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, ts INTEGER NOT NULL, kind TEXT NOT NULL, dedupe TEXT, body TEXT NOT NULL, grp TEXT, gone INTEGER)");
  const body = JSON.stringify({ id: "m1", ts: 5, kind: "event", source: { id: "user:u", name: "u" }, channel: "g", cid: "c-old", priority: "happening", data: { title: "旧" } });
  sql.exec("INSERT INTO ev (id, ts, kind, body, grp) VALUES ('m1', 5, 'event', ?, 'g')", body);
  const store = new EventStore(sql, (fn) => fn());
  assert.deepEqual((await store.byCid("c-old", 0)).map((ev) => ev.id), ["m1"]);
  store.put({ id: "m2", seq: 0, ts: 9, kind: "event", source: { id: "user:u", name: "u" }, channel: "g", cid: "c-new", priority: "happening", data: { title: "新", severity: "normal" } } as Envelope);
  const again = new EventStore(sql, (fn) => fn());
  assert.deepEqual((await again.byCid("c-new", 0)).map((ev) => ev.id), ["m2"]);
  assert.deepEqual((await again.byCid("c-new", 10)), []);
});

test("子号转发主人的合并转发卡: refs 里看不到的原消息换了号也不带出去 (#29530, #487)", async () => {
  const t = chatCore(["u_a"]);
  t.rooms.add("g", "u_a", "member");
  const mine = said(t.store, "g", "群里的");
  const secret = said(t.store, "私密", "主人自己的");
  const card = t.store.put({ id: "card", seq: 0, ts: 1, kind: "event", source: { id: "user:主人", name: "主人" }, channel: "g", priority: "happening", data: { title: "[聊天记录] x", severity: "normal", bundle: { from: "x", count: 2, refs: [mine.seq, secret.seq], head: [] } } } as Envelope);
  t.store.put({ ...secret, seq: 0, data: { title: "主人自己的 (改过)", severity: "normal" } } as Envelope);
  const canSee = (ev: Envelope) => !!t.rooms.member(ev.channel ?? "", "u_a");
  const input = await chatInput(t.store, send({ channel: "g", fwd: card.seq }), canSee, () => canSee);
  assert.ok(typeof input !== "string");
  const refs = (input.data as { bundle: { refs: number[] } }).bundle.refs;
  assert.deepEqual(refs, [mine.seq], "看不到的那条换号后不能借旧号混进去");
});
