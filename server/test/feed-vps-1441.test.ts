import assert from "node:assert/strict";
import { test } from "node:test";
import { FEED_READ_SCOPE, type FeedSignal, type FeedSignalPatch, type KeyInfo } from "@hx-aioa/protocol";
import { CHAT_META_ROUTES } from "../src/api-chat-meta";
import { FEED_SIGNAL_ROUTES } from "../src/api-feed-signals";
import { FEED_TAG_ROUTES } from "../src/api-feed-tags";
import type { Principal } from "../src/core";
import { NS_SIGNAL, NS_TAGS } from "../src/feed-store";
import { hasTable } from "../src/schema";
import { call, chatCore, memberWho, ownerWho } from "./chat-core";
import { OldFeedSignals } from "./feed-signals-old";
import { memSql } from "./sql";
import { fakeVps } from "./vps-fake";
import { meterWrites } from "./write-meter";

// #1441: 信息流已读信号与标签交 VPS hxoad 存; Hub 写 0 行, 回应与改前逐字段一致, 存量带原 rev 迁移, VPS 连不上不删旧表
const CH = "信息流";
const PATH = "/api/v1/feed/signals";
const TAGS_PATH = "/api/v1/chat-agent/feed-tags";
const T0 = 1_700_000_000_000;
const TAG = { id: "ai", label: "AI", desc: "模型与额度" };
const reader: Principal = { owner: false, key: { id: "k1", scopes: ["messages:send", FEED_READ_SCOPE], channels: [CH] } as unknown as KeyInfo };

function room(clock: { now: number }) {
  const t = chatCore(["u_a", "u_b"]);
  t.rooms.add(CH, "u_a", "member");
  t.chats.replaceChat({ channel: CH, updated: 1, view: "feed", agents: [{ name: "代逛", sourceId: "agent:1", keyId: "k1", reads: [], created: 1 }] } as never);
  const vps = fakeVps(() => clock.now);
  vps.attach(t.core);
  return { t, vps };
}

// 同一组批次: 有变有不变, 同批同条两次, 撤回, 换人
const BATCHES: { who: string; at: number; patches: FeedSignalPatch[] }[] = [
  { who: "u_a", at: T0, patches: [{ group: CH, item: "a", state: "fav" }, { group: CH, item: "b", label: "noise", note: "广告" }] },
  { who: "u_a", at: T0, patches: [{ group: CH, item: "a", state: "fav" }, { group: CH, item: "a", opened: true }, { group: CH, item: "a", rel: "wrong" }] },
  { who: "owner", at: T0 + 5, patches: [{ group: CH, item: "a", state: "used" }] },
  { who: "u_a", at: T0 + 3, patches: [{ group: CH, item: "b", label: "useful" }, { group: CH, item: "a", rel: null }, { group: CH, item: "c", state: "dead" }] },
];

test("回应与改前逐字段一致: 同一组批次的写回应, 本人读, Agent 按游标翻页", async () => {
  const clock = { now: T0 };
  const { t } = room(clock);
  const old = new OldFeedSignals(memSql());
  for (const b of BATCHES) {
    clock.now = b.at;
    const want = { signals: [] as FeedSignal[], changed: 0 };
    for (const p of b.patches) {
      const r = old.apply(b.who, p, b.at);
      if (r.changed) want.changed++;
      if (r.signal) want.signals.push(r.signal);
    }
    assert.deepEqual(await t.chats.signals.apply(t.core, b.who, b.patches, b.at), want, `批次 ${b.at}`);
  }
  for (const who of ["u_a", "owner"]) for (const since of [0, T0 + 1]) assert.deepEqual(await t.chats.signals.mine(t.core, who, CH, since), old.mine(who, CH, since));
  for (let cur = 0, n = 0; n < 10; n++) {
    const want = old.since(CH, cur, 2);
    assert.deepEqual(await t.chats.signals.since(t.core, CH, cur, 2), want);
    if (!want.length) break;
    cur = want.at(-1)!.cursor;
  }
});

test("迁移后各路径 Hub 写 0 行: 一批已读, 本人读, Agent 增量, 群主改标签, Agent 追加标签, 删群信号, 删号", async () => {
  const clock = { now: T0 };
  const { t, vps } = room(clock);
  assert.equal(await t.chats.feed.ready(t.core), true);
  t.core.rooms.sharedGroups(); // 成员整份快照 (#2010) 部署后头一次写回 1 行, 跟信息流写法无关, 先建好
  const w = meterWrites(t.sql);
  const a = memberWho("u_a");
  const wrote = await call(t.core, FEED_SIGNAL_ROUTES, a, "POST", PATH, { patches: [{ group: CH, item: "x", state: "fav" }, { group: CH, item: "y", label: "noise" }] });
  assert.equal(wrote.body.changed, 2);
  assert.equal((await call(t.core, FEED_SIGNAL_ROUTES, a, "GET", `${PATH}?group=${encodeURIComponent(CH)}`)).status, 200);
  assert.equal((await call(t.core, FEED_SIGNAL_ROUTES, reader, "GET", PATH)).status, 200);
  const patched = await call(t.core, CHAT_META_ROUTES, ownerWho, "PATCH", `/api/v1/chats/${encodeURIComponent(CH)}`, { feedTags: [TAG] });
  assert.equal(patched.status, 200, JSON.stringify(patched.body));
  assert.deepEqual((patched.body.chat as { feedTags: unknown }).feedTags, [TAG]);
  const listed = await call(t.core, FEED_TAG_ROUTES, reader, "GET", TAGS_PATH);
  assert.deepEqual(listed.body, { tags: [TAG], rev: 1 });
  const added = await call(t.core, FEED_TAG_ROUTES, reader, "POST", TAGS_PATH, { rev: 1, tag: { id: "deal", label: "福利", desc: "能领的" } });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  assert.equal((added.body as { rev: number }).rev, 2);
  await t.chats.signals.forget(t.core, "u_a");
  await t.chats.signals.dropChannel(t.core, CH);
  assert.equal(w.total(), 0, JSON.stringify(w.by));
  assert.deepEqual(vps.rows(NS_SIGNAL), []);
  assert.equal(vps.rows(NS_TAGS).length, 1);
});

test("GET /chats 的 ETag 带标签版本: 改了标签不再回 304", async () => {
  const { t } = room({ now: T0 });
  const first = await call(t.core, CHAT_META_ROUTES, ownerWho, "GET", "/api/v1/chats");
  assert.ok(first.etag);
  assert.equal((await call(t.core, CHAT_META_ROUTES, ownerWho, "GET", "/api/v1/chats", undefined, { "If-None-Match": first.etag! })).status, 304);
  await call(t.core, CHAT_META_ROUTES, ownerWho, "PATCH", `/api/v1/chats/${encodeURIComponent(CH)}`, { feedTags: [TAG] });
  const after = await call(t.core, CHAT_META_ROUTES, ownerWho, "GET", "/api/v1/chats", undefined, { "If-None-Match": first.etag! });
  assert.equal(after.status, 200);
  assert.notEqual(after.etag, first.etag);
  const feed = (after.body.chats as { channel: string; feedTags?: unknown }[]).find((c) => c.channel === CH);
  assert.deepEqual(feed?.feedTags, [TAG]);
});

test("存量迁移带原 rev, 旧游标续读不丢不重; 群资料里的标签挪走; 冷实例按需取回标签", async () => {
  const clock = { now: T0 + 100 };
  const { t, vps } = room(clock);
  const old = new OldFeedSignals(t.sql);
  old.apply("u_a", { group: CH, item: "a", state: "fav" }, T0);
  old.apply("u_b", { group: CH, item: "b", label: "noise", note: "重复" }, T0 + 1);
  const cursor = old.since(CH, 0, 1)[0]!.cursor;
  old.apply("u_a", { group: CH, item: "c", opened: true }, T0 + 2);
  t.chats.patchChat(CH, { feedTags: [TAG], feedRev: 4 } as never);
  const page = await call(t.core, FEED_SIGNAL_ROUTES, reader, "GET", `${PATH}?since=${cursor}`);
  assert.deepEqual((page.body.signals as FeedSignal[]).map((s) => [s.item, s.cursor]), [["b", T0 + 1], ["c", T0 + 2]]);
  assert.equal(hasTable(t.sql, "feed_signal"), false);
  assert.deepEqual(vps.rows(NS_SIGNAL).map((r) => r.rev), [T0, T0 + 1, T0 + 2]);
  const body = t.sql.exec<{ body: string }>("SELECT body FROM chat_meta WHERE channel = ?", CH).one().body;
  assert.equal(JSON.parse(body).feedTags, undefined);
  assert.deepEqual(t.chats.chat(CH)?.feedTags, [TAG]);
  // 迁移后新写的 rev 接着往上
  const next = await t.chats.signals.apply(t.core, "u_a", [{ group: CH, item: "d", state: "fav" }], T0);
  assert.ok(next.signals[0]!.cursor > T0 + 2);
  // 冷实例: 标签只在 VPS, 碰到信息流群时取一次
  const cold = chatCore(["u_a"], t.sql);
  vps.attach(cold.core);
  assert.equal(cold.chats.chat(CH)?.feedTags, undefined);
  await cold.chats.feed.load(cold.core);
  assert.deepEqual(cold.chats.chat(CH)?.feedTags, [TAG]);
  assert.equal(cold.chats.chat(CH)?.feedRev, 4);
});

test("VPS 连不上: 读写 503, 旧表与群资料里的标签都留着, 恢复后整份搬走", async () => {
  const { t, vps } = room({ now: T0 });
  new OldFeedSignals(t.sql).apply("u_a", { group: CH, item: "a", state: "fav" }, T0);
  t.chats.patchChat(CH, { feedTags: [TAG], feedRev: 1 } as never);
  vps.state.down = true;
  await assert.rejects(call(t.core, FEED_SIGNAL_ROUTES, memberWho("u_a"), "POST", PATH, { patches: [{ group: CH, item: "a", state: "used" }] }), (e: { status?: number }) => e.status === 503);
  assert.equal(hasTable(t.sql, "feed_signal"), true);
  assert.deepEqual(t.chats.chat(CH)?.feedTags, [TAG]);
  vps.state.down = false;
  assert.equal(await t.chats.feed.ready(t.core, Date.now() + 61_000), true);
  assert.equal(hasTable(t.sql, "feed_signal"), false);
  assert.deepEqual((await t.chats.signals.mine(t.core, "u_a", CH)).map((s) => [s.item, s.state]), [["a", "fav"]]);
});
