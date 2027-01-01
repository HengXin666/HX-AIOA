import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { POINT_THREAD_FOLD, THREAD_FOLD_OPEN, threadFold, threadFoldText, threadOfMsg, threadReplies, type Envelope, type MsgCard } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { threadReplyOf, turnInput } from "../src/ctx/send";

// #2595: 协作线程的每一步与云 Agent 接着线程回的回合卡只留在线程里, 议题流里每条线程最多一行折叠摘要
const SRC = { id: "ctx:g1", name: "云助手" };
const ev = (seq: number, data: Record<string, unknown> = {}, extra: Partial<Envelope> = {}): Envelope =>
  ({ id: `e${seq}`, seq, ts: seq, kind: "event", source: SRC, priority: "normal", channel: "1001", topic: 7, route: { action: "push", channels: ["ws"], reason: "t" }, data: { ...(messageInput({ text: `m${seq}` }) as { data: object }).data, ...data }, ...extra }) as unknown as Envelope;
const step = (seq: number, id: string, kind = "request", tseq = 1) => ev(seq, { thread: { id, seq: tseq, kind } });
const reply = (seq: number, id: string) => ev(seq, { threadReply: { id } });
const KT = new URL("../../client/android/app/src/proto/kotlin/com/hengxin/aioa/proto/ThreadFold.kt", import.meta.url);

test("回合卡引用线程消息时盖 threadReply, 沿用上一版, 升级与普通消息不盖", () => {
  assert.deepEqual(threadReplyOf(step(3, "t7")), { id: "t7" });
  assert.deepEqual(threadReplyOf(reply(4, "t7")), { id: "t7" });
  assert.equal(threadReplyOf(step(5, "t7", "escalate")), undefined);
  assert.equal(threadReplyOf(ev(6)), undefined);
  assert.equal(threadReplyOf(null), undefined);
});

test("turnInput: 网关回的卡接着线程 @ 时带 threadReply, 议题沿用", async () => {
  const card = { v: 1, state: "done", parts: [{ type: "markdown", text: "查到了" }] } as unknown as MsgCard;
  const core = {} as Parameters<typeof turnInput>[0];
  const g = { id: "g1", uid: "u1", scope: { kind: "room", channel: "1001" } } as unknown as Parameters<typeof turnInput>[1];
  const got = await turnInput(core, g, "1001", "k1", { key: "k1", card }, step(3, "t7"));
  assert.equal(got?.topic, 7);
  assert.deepEqual((got?.data as { threadReply?: unknown }).threadReply, { id: "t7" });
  const plain = await turnInput(core, g, "1001", "k1", { key: "k1", card }, ev(3));
  assert.equal((plain?.data as { threadReply?: unknown }).threadReply, undefined);
  // 之后的段 (prev 是上一版) 沿用
  const next = await turnInput(core, g, "1001", "k1", { key: "k1", card, prev: reply(9, "t7") }, null);
  assert.deepEqual((next?.data as { threadReply?: unknown }).threadReply, { id: "t7" });
});

test("threadFold: 每条线程一行画在最新一条的位置, 升级与普通消息照画", () => {
  const items = [ev(1), step(2, "t7"), reply(3, "t7"), ev(4), step(5, "t9"), step(6, "t7", "ack", 2), step(7, "t7", "escalate", 3), ev(8, {}, { deleted: { by: "u", at: 1 } } as Partial<Envelope>)];
  const rows = threadFold(items);
  const flat = rows.map((r) => ("msg" in r ? r.msg.seq : `${r.fold.thread}@${r.fold.seq}x${r.fold.n}`));
  assert.deepEqual(flat, [1, 4, "t9@5x1", "t7@6x3", 7, 8]);
  assert.equal(threadOfMsg(items[6]!), undefined);
  assert.equal(threadFoldText("t7", 1), `t7 新回复 · ${THREAD_FOLD_OPEN}`);
  assert.equal(threadFoldText("t7", 3), "t7 3 条新回复 · 打开线程");
  assert.deepEqual(threadReplies(items, "t7").map((m) => m.seq), [3]);
});

test("安卓 ThreadFold.kt 与协议同一套: 切点名, 文案, 升级不收", () => {
  const kt = readFileSync(KT, "utf8");
  assert.ok(kt.includes(`"${POINT_THREAD_FOLD}"`), "切点名一致");
  assert.ok(kt.includes(`"${THREAD_FOLD_OPEN}"`), "打开线程 文案一致");
  assert.ok(kt.includes("条") && kt.includes("新回复"), "折叠行文案一致");
  assert.ok(kt.includes('"escalate"'), "升级不收");
  assert.ok(kt.includes("threadReply"), "认 threadReply");
});
