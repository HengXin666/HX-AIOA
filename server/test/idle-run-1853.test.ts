import assert from "node:assert/strict";
import { test } from "node:test";
import { IDLE_REPEAT_MS, type CtxIdleItem, type CtxIdleRun, type CtxIdleScan } from "@hx-aioa/protocol";
import { MAX_TEXT_LENGTH } from "../src/constants";
import { idleLast, idleRun, idleWatch } from "../src/ctx/idle-run";
import { idleChunks, idleJudge, idleText } from "../src/ctx/idle-watch";
import type { CtxReq } from "../src/ctx/route";

// #1853 d13: 每轮对账记下发给谁 (seq) 或为什么没发; 没发出的不记已提醒; force 忽略去重; 超长按正文上限分条
const NOW = 10 * 3_600_000;
const item = (key: string, room = "r1", text = `议题 ${key} 没人在干活; 空闲可点名: 小甲 (群里待命)`): CtxIdleItem => ({ key, kind: "idle", room, topic: 1, to: ["ctx:pm"], text });

function rig(scan: CtxIdleScan, opt: { throwIn?: string } = {}) {
  const kv = new Map<string, unknown>();
  const storage = { get: async (k: string) => kv.get(k), put: async (k: string, v: unknown) => void kv.set(k, v) } as never;
  const posted: Array<{ channel: string; text: string }> = [];
  let seq = 100;
  const core = {
    users: { ownerId: () => "u_owner" },
    ctx: { store: { grant: (id: string) => (id === "pm" ? { name: "NeKo-PM" } : null), grants: () => [] } },
    config: { storage },
    pipeline: {
      fromInput: async (input: { channel: string; data: { summary?: string; title?: string } }) => {
        if (input.channel === opt.throwIn) throw new Error("群不存在");
        posted.push({ channel: input.channel, text: String(input.data.summary ?? input.data.title ?? "") });
        return { seq: ++seq };
      },
    },
    l2a: { aspects: (p: string) => (p === "ctx.idle.scan" ? [{ plugin: "t", run: async () => scan }] : []) },
  } as never;
  return { kv, storage, core, posted };
}

test("#1853 d13 每轮记录存 idle_watch_last: 判出按类, 每群发给谁与消息 seq", async () => {
  const { kv, storage, core } = rig({ idleAll: false, items: [item("idle:1"), { ...item("close:2", "r2"), kind: "close" }] });
  const run = await idleWatch(core, storage, NOW);
  assert.deepEqual([run.items, run.byKind, run.due, run.deduped], [2, { idle: 1, close: 1 }, 2, 0]);
  assert.deepEqual(run.rooms.map((r) => [r.room, r.to, r.toIds, r.keys, r.sent, r.seq]), [["r1", ["NeKo-PM"], ["ctx:pm"], ["idle:1"], true, 101], ["r2", ["NeKo-PM"], ["ctx:pm"], ["close:2"], true, 102]]);
  assert.deepEqual(kv.get("idle_watch_last"), run);
  const again = await idleWatch(core, storage, NOW + 60_000);
  assert.deepEqual([again.deduped, again.due, again.rooms.length], [2, 0, 0], "去重的条数记下");
});

test("#1853 d13 一个群送不出 (抛错) 记原因, 不挡别的群, 也不记已提醒, 下一轮还送", async () => {
  const { kv, storage, core } = rig({ idleAll: false, items: [item("idle:1", "bad"), item("idle:2", "r2")] }, { throwIn: "bad" });
  const run = await idleWatch(core, storage, NOW);
  assert.deepEqual(run.rooms.map((r) => [r.room, r.sent, r.error ?? ""]), [["bad", false, "群不存在"], ["r2", true, ""]]);
  assert.deepEqual(Object.keys(kv.get("idle_watch_sent") as object), ["idle:2"]);
  const next = await idleWatch(core, storage, NOW + 60_000);
  assert.deepEqual([next.due, next.rooms.map((r) => r.room)], [1, ["bad"]], "没送出的下一轮再送");
});

test("#1853 d13 force 忽略去重照样送, 并记下这次送的时刻", async () => {
  const { kv, storage, core, posted } = rig({ idleAll: false, items: [item("idle:1")] });
  await idleWatch(core, storage, NOW);
  const run = await idleWatch(core, storage, NOW + 60_000, { force: true });
  assert.deepEqual([run.force, run.deduped, run.due, run.rooms[0]?.sent, posted.length], [true, 1, 1, true, 2]);
  assert.equal((kv.get("idle_watch_sent") as Record<string, number>)["idle:1"], NOW + 60_000);
  assert.equal((await idleWatch(core, storage, NOW + 60_000 + IDLE_REPEAT_MS - 1)).due, 0);
});

test("#1853 d13 根因: 卡点多时整群正文超 8000 字被 messageInput 拒 → 原来静默 sent:false 又记了已提醒; 现在分条全部送出", async () => {
  const long = Array.from({ length: 40 }, (_, i) => item(`idle:${i}`, "r1", `议题 #${i}「${"很长的议题标题".repeat(6)}」 3 小时没人在干活: ${"某某 出错: 上游返回 502 Bad Gateway ".repeat(5)}; 空闲可点名: 甲 (群里待命), 乙 (群里待命)`));
  assert.ok(idleText(["NeKo-PM"], long, true).length > MAX_TEXT_LENGTH, "单条会超上限");
  const { storage, core, posted } = rig({ idleAll: true, items: long });
  const run = await idleWatch(core, storage, NOW);
  assert.ok(run.rooms.length > 1 && run.rooms.every((r) => r.sent && r.seq), JSON.stringify(run.rooms.map((r) => [r.part, r.error])));
  assert.deepEqual(run.rooms.flatMap((r) => r.keys).length, 40);
  assert.ok(posted.every((p) => p.text.length <= MAX_TEXT_LENGTH && p.text.startsWith("@NeKo-PM")));
  assert.deepEqual(run.rooms.map((r) => r.part), run.rooms.map((_, i) => i + 1));
});

test("#1853 d13 分条: 单条超长截短, 每条都不超上限; 判定记下没调度方可 @ 丢掉的条数", () => {
  const parts = idleChunks(["PM"], [item("a", "r1", "字".repeat(500)), item("b"), item("c")], false, 200);
  assert.ok(parts.every((p) => idleText(["PM"], p, false).length <= 200));
  assert.ok(parts[0]![0]!.text.endsWith("…"));
  const sink: { dropped?: number } = {};
  idleJudge({ now: NOW, topics: [{ id: 9, room: "r1", title: "x", by: "u_owner", last: 0, links: [] }], bridges: [], fails: [], board: [], closed: new Set(), dispatchers: new Map(), leadRoom: new Map() }, sink);
  assert.equal(sink.dropped, 1);
});

test("#1853 d13 GET / POST /ctx/idle 要 dispatch; GET 给上一轮, POST 立即跑 (force 透传)", async () => {
  const { storage, core } = rig({ idleAll: false, items: [item("idle:1")] });
  const c = (perms: string[], body?: unknown): CtxReq => ({ core, req: new Request("http://x/api/v1/ctx/idle", body ? { method: "POST", body: JSON.stringify(body) } : {}), url: new URL("http://x/api/v1/ctx/idle"), params: [], grant: { perms } as never }) as CtxReq;
  await assert.rejects(idleLast(c(["read"])), /dispatch/);
  assert.deepEqual(await (await idleLast(c(["dispatch"]))).json(), { run: null });
  const ran = (await (await idleRun(c(["dispatch"], { force: true }))).json()) as { run: CtxIdleRun };
  assert.equal(ran.run.force, true);
  assert.deepEqual((await (await idleLast(c(["dispatch"]))).json()) as { run: CtxIdleRun }, ran);
  void storage;
});
