import assert from "node:assert/strict";
import { test } from "node:test";
import type { CtxIdleItem, CtxIdleScan } from "@hx-aioa/protocol";
import { MAX_TEXT_LENGTH } from "../src/constants";
import { idleRound } from "../src/ctx/idle-run";
import { idleChunks, idleText } from "../src/ctx/idle-watch";

// #1853: 一个群的卡点拼成一条超 8000 字被 messageInput 拒发, 只回 sent:false 不留原因, 却把键全记成已提醒, 3 小时后再拼出同样超长的正文, 永远静默
const NOW = 10 * 3_600_000;
const item = (n: number, room = "r1", len = 300): CtxIdleItem => ({ key: `idle:${n}:a`, kind: "idle", room, topic: n, to: ["ctx:pm"], text: `议题 #${n} 没人在干活 ${"字".repeat(len)}` });

function harness(scan: CtxIdleScan, fail = new Set<string>()) {
  const kv = new Map<string, unknown>();
  const storage = { get: async (k: string) => kv.get(k), put: async (k: string, v: unknown) => void kv.set(k, v) } as never;
  const texts: string[] = [];
  let seq = 100;
  const core = {
    users: { ownerId: () => "u_owner", get: () => ({ name: "Heng_Xin" }) },
    ctx: { store: { grant: (id: string) => (id === "pm" ? { name: "NeKo-PM" } : null) } },
    pipeline: {
      fromInput: async (input: { channel: string; data: { title: string; summary?: string } }) => {
        if (fail.has(input.channel)) throw new Error("群消息写入失败");
        texts.push(input.data.summary ?? input.data.title);
        return { seq: ++seq };
      },
    },
    l2a: { aspects: (p: string) => (p === "ctx.idle.scan" ? [{ plugin: "t", run: async () => scan }] : []) },
  } as never;
  return { core, storage, texts };
}

test("#1853 一个群 40 条长卡点超过正文上限: 分几条全部送出, 每条不超 8000 字, 每条记各自的 seq", async () => {
  const items = Array.from({ length: 40 }, (_, n) => item(n + 1));
  assert.ok(idleText(["NeKo-PM"], items, false).length > MAX_TEXT_LENGTH, "合成一条会被拒");
  const h = harness({ idleAll: false, items });
  const r = await idleRound(h.core, h.storage, NOW);
  assert.ok(r.sent.length > 1);
  assert.ok(h.texts.every((t) => t.length <= MAX_TEXT_LENGTH && t.startsWith("@NeKo-PM ")));
  assert.deepEqual(r.sent.flatMap((s) => s.keys), items.map((i) => i.key));
  assert.deepEqual(new Set(r.sent.map((s) => s.seq)).size, r.sent.length);
  assert.deepEqual(r.skipped, []);
});

test("#1853 单条卡点自己就超长: 截短加 …, 照样送出", () => {
  const big = item(1, "r1", MAX_TEXT_LENGTH * 2);
  const render = (p: CtxIdleItem[]) => idleText(["NeKo-PM"], p, false);
  const parts = idleChunks([big, item(2)], MAX_TEXT_LENGTH, render);
  assert.equal(parts.length, 2);
  assert.ok(render(parts[0]!).length <= MAX_TEXT_LENGTH);
  assert.ok(parts[0]![0]!.text.endsWith("…"));
  assert.equal(parts[1]![0]!.text, item(2).text, "没超长的不动");
});

test("#1853 一个群送失败: 别的群照发, 失败的写进送达簿带原因, 不记已提醒, 下一轮再送", async () => {
  const scan: CtxIdleScan = { idleAll: false, items: [item(1, "r1"), item(2, "r2")] };
  const fail = new Set(["r1"]);
  const h = harness(scan, fail);
  const r = await idleRound(h.core, h.storage, NOW);
  assert.deepEqual(r.sent.map((s) => s.room), ["r2"]);
  assert.deepEqual(r.skipped.map((s) => [s.key, s.why, s.err]), [["idle:1:a", "failed", "群消息写入失败"]]);
  fail.clear();
  const next = await idleRound(h.core, h.storage, NOW + 60_000);
  assert.deepEqual(next.sent.map((s) => s.room), ["r1"], "失败的下一轮再试, 送成的照常去重");
  assert.deepEqual(next.skipped.map((s) => [s.key, s.why]), [["idle:2:a", "dedupe"]]);
});
