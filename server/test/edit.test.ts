import assert from "node:assert/strict";
import { test } from "node:test";
import { EDIT_HISTORY_MAX, type Envelope } from "@hx-aioa/protocol";
import { CHAT_ROUTES } from "../src/api-chats";
import type { Core, Principal } from "../src/core";
import { EDIT_ROUTES } from "../src/edit";
import { ApiFail } from "../src/http";
import { call, chatCore, memberWho, ownerWho } from "./chat-core";

// 消息编辑 (#1033 片6): 只能改自己的, 原地改不换 seq, 带编辑标记与改前正文
const CH = "开发群";
const ROUTES = [...EDIT_ROUTES, ...CHAT_ROUTES];
const path = (seq: number) => `/api/v1/events/seq/${seq}/edit`;
const keyWho = (id: string): Principal => ({ owner: false, key: { id, name: id, scopes: ["messages:send", "events:write"], channels: [CH] } as never });

async function req(core: Core, w: Principal, seq: number, body?: unknown) {
  try {
    return (await call(core, ROUTES, w, "PUT", path(seq), body)) as { status: number; body: Record<string, any> };
  } catch (e) {
    if (e instanceof ApiFail) return { status: e.status, body: { error: e.message } as Record<string, any> };
    throw e;
  }
}

function room() {
  const t = chatCore(["u_a", "u_b"]);
  t.rooms.add(CH, "u_a", "member");
  t.rooms.add(CH, "u_b", "member");
  Object.assign(t.core, { registry: { source: () => null } });
  const put = (text: string, extra: Partial<Envelope>) =>
    t.store.put({ id: `m_${text}`, seq: 0, ts: 1, kind: "event", channel: CH, priority: "happening", data: { title: text, severity: "normal" }, ...extra } as Envelope);
  const byA = put("早上好", { source: { id: "user:u_a", name: "u_a" }, by: "u_a" } as Partial<Envelope>);
  const byKey = put("构建通过", { source: { id: "key:k1", name: "k1", type: "script" } } as Partial<Envelope>);
  return { ...t, byA: byA.seq, byKey: byKey.seq };
}

test("作者改自己的: seq 不变, 正文换掉, 带编辑标记与改前正文, 推 ev 帧", async () => {
  const t = room();
  const wb = t.connect({ uid: "u_b", member: true });
  const r = await req(t.core, memberWho("u_a"), t.byA, { text: "早上好, 今天开会" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.seq, t.byA);
  const ev = t.store.bySeq(t.byA)!;
  assert.equal(ev.kind === "event" && ev.data.title, "早上好, 今天开会");
  assert.equal(ev.edited?.count, 1);
  assert.deepEqual(ev.edited?.history.map((h) => h.text), ["早上好"]);
  assert.equal(t.store.head(), t.byKey);
  const frames = wb.frames.filter((f) => f.t === "ev");
  assert.equal(frames.length, 1);
  assert.equal((frames[0]!.ev as Envelope).seq, t.byA);
});

test("越权: 群成员改别人的 403, 主人没发过的也 403, 原文不动", async () => {
  const t = room();
  const r = await req(t.core, memberWho("u_b"), t.byA, { text: "改你的" });
  assert.equal(r.status, 403);
  assert.match(String(r.body.error), /只能编辑自己发的消息/);
  assert.equal((await req(t.core, ownerWho, t.byA, { text: "主人改" })).status, 403);
  assert.equal((await req(t.core, keyWho("k2"), t.byKey, { text: "别的 key" })).status, 403);
  const ev = t.store.bySeq(t.byA)!;
  assert.equal(ev.kind === "event" && ev.data.title, "早上好");
  assert.equal(ev.edited, undefined);
});

test("主人不是作者: 改带 cid 的 Agent 回帖 403; 改自己发的通过", async () => {
  const t = room();
  const reply = t.store.put({ id: "m_bot", seq: 0, ts: 1, kind: "event", channel: CH, cid: "c1", priority: "happening", source: { id: "ctx:ctx_1", name: "Codex", type: "ctx" }, data: { title: "收到", severity: "normal" } } as Envelope);
  assert.equal((await req(t.core, ownerWho, reply.seq, { text: "主人篡改" })).status, 403);
  const mine = t.store.put({ id: "m_own", seq: 0, ts: 1, kind: "event", channel: CH, cid: "c2", by: "u_owner", priority: "happening", source: { id: "user:u_owner", name: "主人", type: "user" }, data: { title: "开会", severity: "normal" } } as Envelope);
  assert.equal((await req(t.core, ownerWho, mine.seq, { text: "改到三点开会" })).status, 200);
});

test("群密钥改自己发的: 同等能力 (群密钥只有 send, 没有 events:read)", async () => {
  const t = room();
  const r = await req(t.core, keyWho("k1"), t.byKey, { text: "构建通过, 已发版" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.data.title, "构建通过, 已发版");
});

test("多行正文: 标题取首行, 全文进 summary; 历史最多留 EDIT_HISTORY_MAX 版", async () => {
  const t = room();
  for (let i = 0; i <= EDIT_HISTORY_MAX + 1; i += 1) await req(t.core, memberWho("u_a"), t.byA, { text: `第 ${i} 版\n细节` });
  const ev = t.store.bySeq(t.byA)!;
  assert.equal(ev.kind === "event" && ev.data.title, `第 ${EDIT_HISTORY_MAX + 1} 版`);
  assert.equal(ev.kind === "event" && ev.data.summary, `第 ${EDIT_HISTORY_MAX + 1} 版\n细节`);
  assert.equal(ev.edited?.count, EDIT_HISTORY_MAX + 2);
  assert.equal(ev.edited?.history.length, EDIT_HISTORY_MAX);
});

test("幂等与校验: 同文不写库不推帧, 空正文 400, 墓碑 400, 不存在 404", async () => {
  const t = room();
  const wb = t.connect({ uid: "u_b", member: true });
  const same = await req(t.core, memberWho("u_a"), t.byA, { text: "早上好" });
  assert.equal(same.status, 200);
  assert.equal(t.store.bySeq(t.byA)!.edited, undefined);
  assert.equal(wb.frames.filter((f) => f.t === "ev").length, 0);
  assert.equal((await req(t.core, memberWho("u_a"), t.byA, { text: "  " })).status, 400);
  assert.equal((await req(t.core, memberWho("u_a"), t.byA, {})).status, 400);
  assert.equal((await req(t.core, memberWho("u_a"), 99_999, { text: "x" })).status, 404);
  const ev = t.store.bySeq(t.byA)!;
  t.store.rewrite({ ...ev, deleted: { mode: "recall", at: 2, seq: ev.seq } } as Envelope);
  assert.equal((await req(t.core, memberWho("u_a"), t.byA, { text: "复活" })).status, 400);
});

test("切点 message.edit: 插件能改正文, 也能放行非作者或拦下作者", async () => {
  const t = room();
  type X = { editor: string; author: boolean; text: string };
  const aspects = (point: string) =>
    point === "message.edit"
      ? [{ plugin: "p.mod", run: async (x: X, next: (y?: unknown) => Promise<{ allow: boolean; text?: string }>) => (x.editor === "u_b" ? { allow: true, text: `${x.text} (管理员代改)` } : next({ ...x, text: x.text.trim() })) }]
      : [];
  Object.assign(t.core, { l2a: { aspects } });
  const own = await req(t.core, memberWho("u_a"), t.byA, { text: "  早上好呀  " });
  assert.equal(own.body.data.title, "早上好呀");
  const other = await req(t.core, memberWho("u_b"), t.byA, { text: "修正错别字" });
  assert.equal(other.status, 200);
  assert.equal(other.body.data.title, "修正错别字 (管理员代改)");
});
