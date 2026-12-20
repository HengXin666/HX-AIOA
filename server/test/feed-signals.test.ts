import assert from "node:assert/strict";
import { test } from "node:test";
import { applyFeedSignal, FEED_READ_SCOPE, MAX_FEED_SIGNAL_NOTE, parseFeedSignalWrite, type FeedSignal, type KeyInfo } from "@hx-aioa/protocol";
import { FEED_SIGNAL_ROUTES } from "../src/api-feed-signals";
import type { Principal } from "../src/core";
import { FeedSignals } from "../src/feed-signals";
import { call, chatCore, memberWho, ownerWho } from "./chat-core";
import { memSql } from "./sql";

const CH = "信息流";
const OTHER = "别的群";
const PATH = "/api/v1/feed/signals";
const T0 = 1_700_000_000_000;
const agentWho = (id: string, scopes: string[]): Principal => ({ owner: false, key: { id, scopes, channels: [CH] } as unknown as KeyInfo });
const sigs = (r: { body: Record<string, unknown> }) => r.body.signals as FeedSignal[];

function room() {
  const t = chatCore(["u_a", "u_b"]);
  t.rooms.add(CH, "u_a", "member");
  t.chats.replaceChat({ channel: CH, updated: 1, view: "feed", agents: [{ name: "代逛", sourceId: "agent:1", keyId: "k1", reads: [], created: 1 }] } as never);
  t.chats.replaceChat({ channel: OTHER, updated: 1, agents: [{ name: "别的", sourceId: "agent:2", keyId: "k2", reads: [], created: 1 }] } as never);
  return t;
}

test("状态表: 三个标记互斥, 理由只跟着噪音, 打开时间只记第一次, 没变返回 null", () => {
  const p = { group: CH, item: "a" };
  const fav = applyFeedSignal(null, { ...p, state: "fav" }, T0);
  assert.deepEqual(fav, { state: "fav" });
  assert.deepEqual(applyFeedSignal(fav, { ...p, state: "used" }, T0), { state: "used" });
  assert.equal(applyFeedSignal(fav, { ...p, state: "fav" }, T0), null);
  const noise = applyFeedSignal(fav, { ...p, label: "noise", note: "标题党" }, T0);
  assert.deepEqual(noise, { state: "fav", label: "noise", note: "标题党" });
  assert.deepEqual(applyFeedSignal(noise, { ...p, label: "useful" }, T0), { state: "fav", label: "useful" });
  assert.deepEqual(applyFeedSignal(null, { ...p, label: "useful", note: "忽略" }, T0), { label: "useful" });
  const opened = applyFeedSignal(null, { ...p, opened: true }, T0);
  assert.deepEqual(opened, { openedAt: T0 });
  assert.equal(applyFeedSignal(opened, { ...p, opened: true }, T0 + 5), null);
  assert.deepEqual(applyFeedSignal({ state: "dead" }, { ...p, state: null }, T0), {});
});

test("请求体校验: 字段取值, 理由长度上限, 空白折叠", () => {
  assert.match(parseFeedSignalWrite({}) as string, /patches/);
  assert.match(parseFeedSignalWrite({ patches: [{ group: CH, item: "a", state: "star" }] }) as string, /state/);
  assert.match(parseFeedSignalWrite({ patches: [{ group: CH, item: "a", label: "bad" }] }) as string, /label/);
  assert.match(parseFeedSignalWrite({ patches: [{ group: CH, item: "a", note: "x".repeat(MAX_FEED_SIGNAL_NOTE + 1) }] }) as string, /note/);
  assert.match(parseFeedSignalWrite({ patches: [{ group: CH, item: "a", opened: false }] }) as string, /opened/);
  const ok = parseFeedSignalWrite({ patches: [{ group: CH, item: "a", label: "noise", note: "  重复\n 推过  " }] });
  assert.deepEqual(ok, { patches: [{ group: CH, item: "a", label: "noise", note: "重复 推过" }] });
});

test("存储: 只写真正变了的行, 游标只增", () => {
  const sql = memSql();
  const s = new FeedSignals(sql);
  const a = s.apply("u_a", { group: CH, item: "x", state: "fav" }, T0);
  assert.equal(a.changed, true);
  assert.equal(s.apply("u_a", { group: CH, item: "x", state: "fav" }, T0 + 1).changed, false);
  const b = s.apply("u_a", { group: CH, item: "x", opened: true }, T0);
  assert.equal(b.changed, true);
  assert.ok(b.signal!.cursor > a.signal!.cursor);
  assert.deepEqual(s.mine("u_a", CH).map((x) => [x.item, x.state, x.openedAt]), [["x", "fav", T0]]);
  assert.deepEqual(s.mine("u_b", CH), []);
  assert.deepEqual(s.since(CH, a.signal!.cursor, 10).map((x) => x.account), ["u_a"]);
  // 关联错了 (#732) 存一列, 读回原样, 撤回清掉
  assert.equal(s.apply("u_a", { group: CH, item: "x", rel: "wrong" }, T0 + 2).signal!.rel, "wrong");
  assert.deepEqual(s.mine("u_a", CH).map((x) => [x.state, x.rel]), [["fav", "wrong"]]);
  assert.equal(s.apply("u_a", { group: CH, item: "x", rel: null }, T0 + 3).signal!.rel, undefined);
  s.dropChannel(CH);
  assert.deepEqual(s.mine("u_a", CH), []);
});

test("存储: 没有 rel 列的老表打开时补上", () => {
  const sql = memSql();
  sql.exec("CREATE TABLE feed_signal (grp TEXT NOT NULL, item TEXT NOT NULL, account TEXT NOT NULL, state TEXT, label TEXT, note TEXT, opened INTEGER, at INTEGER NOT NULL, rev INTEGER NOT NULL, PRIMARY KEY (grp, item, account)) WITHOUT ROWID");
  sql.exec("INSERT INTO feed_signal (grp, item, account, state, at, rev) VALUES (?, ?, ?, ?, ?, ?)", CH, "x", "u_a", "fav", T0, T0);
  const s = new FeedSignals(sql);
  assert.deepEqual(s.apply("u_a", { group: CH, item: "x", rel: "wrong" }, T0 + 1).signal, { group: CH, item: "x", state: "fav", rel: "wrong", at: T0 + 1, cursor: T0 + 1 });
});

test("接口: 成员写自己的信号, 换设备读回同一份; 读不到的群不能写", async () => {
  const t = room();
  const a = memberWho("u_a");
  const w = await call(t.core, FEED_SIGNAL_ROUTES, a, "POST", PATH, { patches: [{ group: CH, item: "linux.do/t/1", state: "fav" }, { group: CH, item: "linux.do/t/2", label: "noise", note: "广告" }] });
  assert.equal(w.status, 200, JSON.stringify(w.body));
  assert.equal(w.body.changed, 2);
  const again = await call(t.core, FEED_SIGNAL_ROUTES, a, "POST", PATH, { patches: [{ group: CH, item: "linux.do/t/1", state: "fav" }] });
  assert.equal(again.body.changed, 0);
  const mine = await call(t.core, FEED_SIGNAL_ROUTES, a, "GET", `${PATH}?group=${encodeURIComponent(CH)}`);
  assert.deepEqual(sigs(mine).map((s) => [s.item, s.state ?? null, s.label ?? null, s.note ?? null]), [
    ["linux.do/t/1", "fav", null, null],
    ["linux.do/t/2", null, "noise", "广告"],
  ]);
  assert.deepEqual(sigs(await call(t.core, FEED_SIGNAL_ROUTES, ownerWho, "GET", `${PATH}?group=${encodeURIComponent(CH)}`)), []);
  assert.equal((await call(t.core, FEED_SIGNAL_ROUTES, memberWho("u_b"), "POST", PATH, { patches: [{ group: CH, item: "z", state: "fav" }] })).status, 403);
  assert.equal((await call(t.core, FEED_SIGNAL_ROUTES, a, "GET", PATH)).status, 400);
});

test("Agent: 有 feedback:read 才读得到本群增量, 游标前进; 只有推送权限的密钥 403, 也不能写", async () => {
  const t = room();
  await call(t.core, FEED_SIGNAL_ROUTES, memberWho("u_a"), "POST", PATH, { patches: [{ group: CH, item: "a", state: "used" }] });
  await call(t.core, FEED_SIGNAL_ROUTES, ownerWho, "POST", PATH, { patches: [{ group: OTHER, item: "b", state: "fav" }] });
  const reader = agentWho("k1", ["messages:send", FEED_READ_SCOPE]);
  const first = await call(t.core, FEED_SIGNAL_ROUTES, reader, "GET", PATH);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.deepEqual(sigs(first).map((s) => [s.item, s.state, s.by]), [["a", "used", "u_a"]]);
  const cursor = first.body.cursor as string;
  const none = await call(t.core, FEED_SIGNAL_ROUTES, reader, "GET", `${PATH}?since=${cursor}`);
  assert.deepEqual(sigs(none), []);
  assert.equal(none.body.cursor, cursor);
  await call(t.core, FEED_SIGNAL_ROUTES, memberWho("u_a"), "POST", PATH, { patches: [{ group: CH, item: "a", opened: true }] });
  assert.deepEqual(sigs(await call(t.core, FEED_SIGNAL_ROUTES, reader, "GET", `${PATH}?since=${cursor}`)).map((s) => s.item), ["a"]);
  const sendOnly = await call(t.core, FEED_SIGNAL_ROUTES, agentWho("k1", ["messages:send", "events:write"]), "GET", PATH);
  assert.equal(sendOnly.status, 403);
  assert.match(String(sendOnly.body.error), /feedback:read/);
  assert.equal((await call(t.core, FEED_SIGNAL_ROUTES, reader, "POST", PATH, { patches: [{ group: CH, item: "a", state: "dead" }] })).status, 403);
});

test("一次性迁移: 已接入的 Agent 密钥补上 feedback:read, 只跑一次", () => {
  const t = room();
  const keys = new Map<string, KeyInfo>([["k1", { id: "k1", scopes: ["messages:send", "events:write"] } as KeyInfo], ["k2", { id: "k2", scopes: ["messages:send", FEED_READ_SCOPE] } as KeyInfo]]);
  const registry = { key: (id: string) => keys.get(id) ?? null, saveKey: (k: KeyInfo) => void keys.set(k.id, k) };
  const core = { chats: t.chats, registry } as never;
  assert.equal(t.chats.signals.grantRead(core), 1);
  assert.deepEqual(keys.get("k1")!.scopes, ["messages:send", "events:write", FEED_READ_SCOPE]);
  keys.set("k1", { id: "k1", scopes: [] } as unknown as KeyInfo);
  assert.equal(t.chats.signals.grantRead(core), 0);
});
