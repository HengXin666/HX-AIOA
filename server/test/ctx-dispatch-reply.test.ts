import assert from "node:assert/strict";
import { test } from "node:test";
import { CLOUD_AGENT_CODE, type CtxDispatched } from "@hx-aioa/protocol";
import { matchReply, normalizeMessage, replyTurn } from "../src/cloud-agent/render";
import { dedupeSend } from "../src/ctx/dispatch";
import { ApiFail } from "../src/http";

// #880: 网关发活同一条出现 5 次; Agent 回了, ctx ask --wait / ctx reply --wait 一直 "未回复"
const msg = (id: string, role: string, text: string, createdAt: number, extra: Record<string, unknown> = {}) => normalizeMessage({ id, role, text, createdAt, ...extra });

test("回复匹配认来源前缀: 发送接口回 hark_<id>, 会话列表里是 <id>", () => {
  const list = [msg("p0", "user", "上一条", 1), msg("r0", "assistant", "上一条的回答", 2), msg("m1", "user", "做 A", 3), msg("a1", "assistant", "A 做完了", 4)];
  assert.equal(matchReply(list, "hark_m1")?.id, "a1");
  assert.equal(matchReply(list, "m1")?.id, "a1", "原样有照旧");
  assert.equal(matchReply(list, "hark_m9"), undefined);
});

test("同一条被重发了几次: 拿到哪一条的 id 都对得上合并后的那一回合; 别的用户消息之后的不算", () => {
  const dup = [1, 2, 3, 4, 5].map((i) => msg(`u${i}`, "user", "做 A", i));
  const list = [...dup, msg("a1", "assistant", "A 做完了", 9)];
  for (const u of dup) assert.equal(matchReply(list, `hark_${u.id}`)?.id, "a1", u.id);
  const other = [msg("u1", "user", "做 A", 1), msg("u2", "user", "做 B", 2), msg("a1", "assistant", "B 做完了", 3)];
  assert.equal(matchReply(other, "u1"), undefined);
});

test("一回合多条回复: 全收到下一条用户消息为止", () => {
  const list = [
    msg("m1", "user", "做 A", 1),
    msg("a1", "assistant", "我先找找", 2, { toolCalls: [{ name: "web_search", status: "done" }] }),
    msg("a2", "assistant", "找到了, 结论是 X", 3),
    msg("u2", "user", "下一个", 4),
    msg("a3", "assistant", "别的", 5),
  ];
  assert.deepEqual(replyTurn(list, "hark_m1").map((m) => m.id), ["a1", "a2"]);
  assert.deepEqual(replyTurn(list, "a1").map((m) => m.id), ["a1", "a2"], "messageId 本身是回复从它起");
});

const OK: CtxDispatched = { messageId: "m1", gateway: "gw", agentId: "bot1" };

test("发活去重: 同一 cid 还在发时重试等同一次, 发成了回原结果, 只真发一次", async () => {
  let n = 0;
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const send = async () => (n++, await gate, OK);
  const a = dedupeSend("g\nk1", send);
  const b = dedupeSend("g\nk1", send);
  release();
  assert.deepEqual(await a, OK);
  assert.deepEqual(await b, { ...OK, dup: true }, "#998 重试回原结果标 dup");
  assert.deepEqual(await dedupeSend("g\nk1", send), { ...OK, dup: true });
  assert.equal(n, 1);
  await dedupeSend("g\nk2", send);
  await dedupeSend(undefined, send);
  assert.equal(n, 3, "别的 cid 与不带 cid 照发");
});

test("发活去重: 上游明确拒了 (4xx) 可再发; 结果不明 (502 超时) 不再重发", async () => {
  let n = 0;
  const denied = async (): Promise<CtxDispatched> => (n++, Promise.reject(new ApiFail(403, CLOUD_AGENT_CODE, "被拦")));
  await assert.rejects(dedupeSend("g\nd", denied), (e: unknown) => e instanceof ApiFail && e.status === 403);
  await assert.rejects(dedupeSend("g\nd", denied), (e: unknown) => e instanceof ApiFail && e.status === 403);
  assert.equal(n, 2, "403 没送达, 同一 cid 可再试");
  n = 0;
  const slow = async (): Promise<CtxDispatched> => (n++, Promise.reject(new ApiFail(502, CLOUD_AGENT_CODE, "连不上云端: The operation was aborted due to timeout")));
  for (let i = 0; i < 5; i++) await assert.rejects(dedupeSend("g\ns", slow), (e: unknown) => e instanceof ApiFail && e.status === 502 && /可能已经收下/.test(e.message));
  assert.equal(n, 1, "超时的那次网关可能已收下, CLI 重试 5 次也只发一次");
});
