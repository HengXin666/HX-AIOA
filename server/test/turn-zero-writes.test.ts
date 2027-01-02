import assert from "node:assert/strict";
import { test } from "node:test";
import { type CloudMessage, type MsgCard } from "@hx-aioa/protocol";
import { normalizeMessage } from "../src/cloud-agent/render";
import { at, cardOf, md, setup } from "./bridge-turn-rig";
import { memSql } from "./sql";
import { meterWrites } from "./write-meter";

// #1350: 回合卡进行中的中间版零行写 (只有开张与落定落库); 休眠丢了中间版时落定前按网关会话重建, 落定的卡不缺回复
const T0 = Date.now();
const STEP_MS = 15_000;
const texts = (c: MsgCard) => c.parts.flatMap((p) => (p.type === "markdown" ? [p.text] : []));

test("桥接一回合: 开张后 20 步进行中 (动态 + 接回复, 5 分钟) 一行不写, 不排闹钟; 落定原地写不换 seq (#1463), 卡里回复齐全", async () => {
  const t = setup(memSql(), []);
  const hark = await t.grant();
  await t.say(hark, "@Hark 跑个长任务");
  await at(T0, () => t.ctx.bridgeDoing("gw", "m1", "正在思考"));
  await at(T0 + 1000, () => t.ctx.bridged("gw", "m1", md("r0"), true));
  const opened = t.cards(hark)[0]!;
  const w = meterWrites(t.sql);
  for (let i = 1; i <= 20; i++) {
    const now = T0 + i * STEP_MS;
    if (i % 2) assert.equal(await at(now, () => t.ctx.bridgeDoing("gw", "m1", `正在执行 step${i}`)), true);
    else assert.equal(await at(now, () => t.ctx.bridgeMore("gw", "m1", { op: "append", parts: md(`r${i / 2}`) })), true);
  }
  assert.deepEqual(w.by, {}, "进行中零行写 (按表)");
  assert.deepEqual(t.timers, [], "不排进度卡闹钟");
  assert.equal(t.ctx.store.bridgeByMid("gw", "m1")?.live, "正在执行 step19", "动态在内存里读得到");
  assert.equal(t.ctx.store.bridgeByMid("gw", "m1")?.done, T0 + 20 * STEP_MS, "盯梢最近回复时间在内存里读得到");
  const live = t.cards(hark)[0]!;
  assert.equal(live.seq, opened.seq, "补拉读到的是同 seq 的最新版");
  assert.deepEqual(texts(cardOf(live)), ["r0", ...Array.from({ length: 10 }, (_, i) => `r${i + 1}`)]);
  await at(T0 + 21 * STEP_MS, () => t.ctx.bridgeEnd("gw", "m1"));
  assert.ok(w.total() > 0, "落定落库");
  const done = t.cards(hark);
  assert.equal(done.length, 1);
  assert.equal(done[0]!.seq, opened.seq, "落定原地写, seq 不变 (#1463)");
  assert.ok((done[0]!.rev ?? 0) > opened.seq, "记了 rev, 补拉游标靠它");
  assert.equal(cardOf(done[0]).state, "done");
  assert.deepEqual(texts(cardOf(done[0])), ["r0", ...Array.from({ length: 10 }, (_, i) => `r${i + 1}`)]);
});

test("休眠丢了中间版: 新实例接着盯, 落定前按网关会话重建, 落定的卡回复齐全不重复", async () => {
  const sql = memSql();
  const msgs: CloudMessage[] = [];
  const add = (id: string, role: "user" | "assistant", text: string) => msgs.push(normalizeMessage({ id, role, text, createdAt: msgs.length + 1 }));
  const a = setup(sql, msgs);
  const hark = await a.grant();
  await a.say(hark, "@Hark 跑个长任务");
  add("m1", "user", "转发");
  add("r1", "assistant", "第一段");
  await at(T0, () => a.hook());
  add("r2", "assistant", "第二段");
  add("r3", "assistant", "第三段");
  await at(T0 + 61_000, () => a.fire(T0 + 61_000));
  assert.deepEqual(texts(cardOf(a.cards(hark)[0])), ["第一段", "第二段", "第三段"], "休眠前在内存里接上了");
  // 休眠: 内存全丢, 库里是开张那版
  const b = setup(sql, msgs);
  assert.deepEqual(texts(cardOf(b.cards(hark)[0])), ["第一段"], "库里只有开张那版");
  add("r4", "assistant", "第四段");
  add("u2", "user", "下一句");
  await at(T0 + 122_000, () => b.fire(T0 + 122_000));
  const done = b.cards(hark);
  assert.equal(done.length, 1);
  assert.equal(cardOf(done[0]).state, "done");
  assert.deepEqual(texts(cardOf(done[0])), ["第一段", "第二段", "第三段", "第四段"], "重建后落定, 回复齐全不重复");
  assert.equal(b.ctx.store.bridgeByMid("gw", "m1")?.state, "replied");
});

test("没休眠时落定不重建 (不多取一次会话)", async () => {
  const msgs: CloudMessage[] = [];
  const add = (id: string, role: "user" | "assistant", text: string) => msgs.push(normalizeMessage({ id, role, text, createdAt: msgs.length + 1 }));
  const a = setup(memSql(), msgs);
  const hark = await a.grant();
  await a.say(hark, "@Hark 跑个长任务");
  add("m1", "user", "转发");
  add("r1", "assistant", "第一段");
  await at(T0, () => a.hook());
  add("r2", "assistant", "第二段");
  add("u2", "user", "下一句");
  a.asked.n = 0;
  await at(T0 + 61_000, () => a.fire(T0 + 61_000));
  assert.deepEqual(texts(cardOf(a.cards(hark)[0])), ["第一段", "第二段"]);
  assert.equal(cardOf(a.cards(hark)[0]).state, "done");
  assert.equal(a.asked.n, 1, "只有盯梢那一次");
});
