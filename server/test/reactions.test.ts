import assert from "node:assert/strict";
import { test } from "node:test";
import { type Reaction, reactionEmoji, REACTION_KINDS_MAX } from "@hx-aioa/protocol";
import { CHAT_ROUTES } from "../src/api-chats";
import type { Core, Principal } from "../src/core";
import { ApiFail } from "../src/http";
import { REACTION_ROUTES } from "../src/reactions";
import { OWNER_UID, call, chatCore, memberWho, ownerWho, said } from "./chat-core";

const CH = "开发群";
const ROUTES = [...REACTION_ROUTES, ...CHAT_ROUTES];
const path = (seq: number) => `/api/v1/events/seq/${seq}/reactions`;
const reacts = (r: { body: Record<string, unknown> }) => r.body.reactions as Reaction[];
const who = (rs: Reaction[]) => rs.map((r) => [r.emoji, r.users.map((u) => u.id)]);
const reactFrames = (frames: Record<string, unknown>[]) => frames.filter((f) => f.t === "reaction");

// 路由里抛的 ApiFail 按 api.ts 的方式换成状态码
async function req(core: Core, w: Principal, method: string, p: string, body?: unknown) {
  try {
    return await call(core, ROUTES, w, method, p, body);
  } catch (e) {
    if (e instanceof ApiFail) return { status: e.status, etag: null, body: { error: e.message, code: e.code } as Record<string, unknown> };
    throw e;
  }
}

function room() {
  const t = chatCore(["u_a", "u_b", "u_c"]);
  t.rooms.add(CH, "u_a", "member");
  t.rooms.add(CH, "u_b", "member");
  const m = said(t.store, CH, "你好");
  return { ...t, seq: m.seq };
}

test("贴上: 回整条反应, 消息本身带上, seq 不变", async () => {
  const t = room();
  const r = await req(t.core, memberWho("u_a"), "PUT", path(t.seq), { emoji: "👍" });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { seq: t.seq, reactions: [{ emoji: "👍", users: [{ id: "u_a", name: "u_a" }] }] });
  const ev = t.store.bySeq(t.seq)!;
  assert.deepEqual(who(ev.reactions!), [["👍", ["u_a"]]]);
  assert.equal(t.store.head(), t.seq);
  const page = await req(t.core, memberWho("u_b"), "GET", `/api/v1/chats/${encodeURIComponent(CH)}/messages`);
  assert.deepEqual(who(((page.body.messages as { reactions?: Reaction[] }[])[0]!.reactions)!), [["👍", ["u_a"]]]);
});

test("取消: ?emoji= 与 body 都认, 取消到没人时字段去掉", async () => {
  const t = room();
  await req(t.core, memberWho("u_a"), "PUT", path(t.seq), { emoji: "👍" });
  await req(t.core, memberWho("u_a"), "PUT", path(t.seq), { emoji: "🎉" });
  const r1 = await req(t.core, memberWho("u_a"), "DELETE", `${path(t.seq)}?emoji=${encodeURIComponent("👍")}`);
  assert.deepEqual(who(reacts(r1)), [["🎉", ["u_a"]]]);
  const r2 = await req(t.core, memberWho("u_a"), "DELETE", path(t.seq), { emoji: "🎉" });
  assert.deepEqual(reacts(r2), []);
  assert.equal("reactions" in t.store.bySeq(t.seq)!, false);
});

test("幂等: 重复贴与重复取消不写库不推帧", async () => {
  const t = room();
  const wb = t.connect({ uid: "u_b", member: true });
  await req(t.core, memberWho("u_a"), "PUT", path(t.seq), { emoji: "👍" });
  const again = await req(t.core, memberWho("u_a"), "PUT", path(t.seq), { emoji: "👍" });
  assert.equal(again.status, 200);
  assert.deepEqual(who(reacts(again)), [["👍", ["u_a"]]]);
  const none = await req(t.core, memberWho("u_a"), "DELETE", `${path(t.seq)}?emoji=${encodeURIComponent("❤️")}`);
  assert.equal(none.status, 200);
  assert.deepEqual(who(reacts(none)), [["👍", ["u_a"]]]);
  assert.equal(reactFrames(wb.frames).length, 1);
});

test("多人: 同一表情按贴的先后, 表情按第一次贴的先后; GET 查谁贴了", async () => {
  const t = room();
  await req(t.core, memberWho("u_b"), "PUT", path(t.seq), { emoji: "😂" });
  await req(t.core, memberWho("u_a"), "PUT", path(t.seq), { emoji: "👍" });
  await req(t.core, ownerWho, "PUT", path(t.seq), { emoji: "😂" });
  await req(t.core, memberWho("u_a"), "PUT", path(t.seq), { emoji: "😂" });
  const got = await req(t.core, memberWho("u_b"), "GET", path(t.seq));
  assert.equal(got.status, 200);
  assert.deepEqual(who(reacts(got)), [["😂", ["u_b", OWNER_UID, "u_a"]], ["👍", ["u_a"]]]);
  assert.equal(reacts(got)[0]!.users[1]!.name, OWNER_UID);
});

test("不是群成员: 贴与取消 403, 读不到的 404; 只看得到项目的也不能贴", async () => {
  const t = room();
  assert.equal((await req(t.core, memberWho("u_c"), "PUT", path(t.seq), { emoji: "👍" })).status, 404);
  assert.equal((await req(t.core, memberWho("u_c"), "GET", path(t.seq))).status, 404);
  Object.assign(t.core.projects, { canSeeChat: () => true });
  assert.equal((await req(t.core, memberWho("u_c"), "PUT", path(t.seq), { emoji: "👍" })).status, 403);
  assert.equal((await req(t.core, memberWho("u_c"), "GET", path(t.seq))).status, 200);
  const reader: Principal = { owner: false, key: { id: "k1", name: "只读", scopes: ["events:read"], channels: ["*"] } as never };
  assert.equal((await req(t.core, reader, "PUT", path(t.seq), { emoji: "👍" })).status, 403);
  assert.equal((await req(t.core, memberWho("u_a"), "PUT", path(9999), { emoji: "👍" })).status, 404);
  assert.equal(t.store.bySeq(t.seq)!.reactions, undefined);
});

test("Agent key 能在自己的群贴, 记来源 id 与名字", async () => {
  const t = room();
  Object.assign(t.core, { registry: { source: () => null } });
  const agent: Principal = { owner: false, key: { id: "k2", name: "小助手", scopes: ["events:read", "messages:send"], channels: [CH] } as never };
  const r = await req(t.core, agent, "PUT", path(t.seq), { emoji: "👀" });
  assert.equal(r.status, 200);
  assert.deepEqual(reacts(r), [{ emoji: "👀", users: [{ id: "key:k2", name: "小助手" }] }]);
});

test("推送帧: 群成员与主人收 { t, channel, seq, reactions }, 群外的不收", async () => {
  const t = room();
  const owner = t.connect({ uid: OWNER_UID });
  const wb = t.connect({ uid: "u_b", member: true });
  const wc = t.connect({ uid: "u_c", member: true });
  await req(t.core, memberWho("u_a"), "PUT", path(t.seq), { emoji: "🙏" });
  const want = { t: "reaction", channel: CH, seq: t.seq, reactions: [{ emoji: "🙏", users: [{ id: "u_a", name: "u_a" }] }] };
  assert.deepEqual(reactFrames(wb.frames), [want]);
  assert.deepEqual(reactFrames(owner.frames), [want]);
  assert.deepEqual(reactFrames(wc.frames), []);
  await req(t.core, memberWho("u_a"), "DELETE", `${path(t.seq)}?emoji=${encodeURIComponent("🙏")}`);
  assert.deepEqual(reactFrames(wb.frames).at(-1), { ...want, reactions: [] });
});

test("校验: 只收一个表情; 种类上限; 撤回的不能贴", async () => {
  for (const ok of ["👍", "❤️", "👍🏽", "👨‍👩‍👧", "🇨🇳", "1️⃣", " 🎉 "]) assert.ok(reactionEmoji(ok), ok);
  for (const bad of ["", "a", "好", "👍👍", "<b>", 3, null, "👨‍👩‍👧‍👦‍👦‍👦"]) assert.equal(reactionEmoji(bad), null, String(bad));
  const t = room();
  assert.equal((await req(t.core, memberWho("u_a"), "PUT", path(t.seq), { emoji: "hi" })).status, 400);
  assert.equal((await req(t.core, memberWho("u_a"), "PUT", path(t.seq), {})).status, 400);
  const pool = ["😀", "😃", "😄", "😁", "😆", "😅", "🤣", "😂", "🙂", "🙃", "😉", "😊", "😇", "🥰", "😍", "🤩", "😘", "😗", "😚", "😙", "😋"];
  for (const e of pool.slice(0, REACTION_KINDS_MAX)) assert.equal((await req(t.core, memberWho("u_a"), "PUT", path(t.seq), { emoji: e })).status, 200);
  assert.equal((await req(t.core, memberWho("u_b"), "PUT", path(t.seq), { emoji: pool[REACTION_KINDS_MAX] })).status, 400);
  assert.equal((await req(t.core, memberWho("u_b"), "PUT", path(t.seq), { emoji: pool[0] })).status, 200);
  const gone = said(t.store, CH, "撤了");
  t.store.put({ ...gone, deleted: { mode: "recall", at: 2, seq: gone.seq } });
  const tomb = t.store.head();
  assert.equal((await req(t.core, memberWho("u_a"), "PUT", path(tomb), { emoji: "👍" })).status, 400);
});

test("切点 message.reaction.set: 插件能换表情, 也能拦下", async () => {
  const t = room();
  const aspects = (point: string) =>
    point === "message.reaction.set"
      ? [{ plugin: "p.swap", run: async (x: { emoji: string; user: { id: string } }, next: (y?: unknown) => Promise<unknown>) => (x.user.id === "u_b" ? { skip: true } : next({ ...x, emoji: x.emoji === "👎" ? "👍" : x.emoji })) }]
      : [];
  Object.assign(t.core, { l2a: { aspects } });
  assert.deepEqual(who(reacts(await req(t.core, memberWho("u_a"), "PUT", path(t.seq), { emoji: "👎" }))), [["👍", ["u_a"]]]);
  const skipped = await req(t.core, memberWho("u_b"), "PUT", path(t.seq), { emoji: "👍" });
  assert.equal(skipped.status, 200);
  assert.deepEqual(who(reacts(skipped)), [["👍", ["u_a"]]]);
});
