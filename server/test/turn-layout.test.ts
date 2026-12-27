import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// 云 Agent 群消息两种版式 (#1835): 协议 turnLayout 按样例排, 安卓 TurnLayoutTest 读同一份; 卡尾小字解析与续写
const P = await import("@hx-aioa/protocol");
type Want = { slots: (number | string)[]; locate: [number, number][]; link?: [number, number][] };
type Case = { name: string; rows: Parameters<typeof P.turnLayout>[0]; latest: Want; locate: Want };
const fx = JSON.parse(readFileSync(new URL("../../protocol/fixtures/turn-layout/cases.json", import.meta.url), "utf8")) as { cases: Case[] };

const slotText = (s: ReturnType<typeof P.turnLayout>["slots"][number]) => ("seq" in s ? s.seq : `${s.near ? "near" : "moved"}:${s.moved}`);

test("两种版式按协议样例排群流", () => {
  for (const c of fx.cases) {
    for (const mode of P.TURN_LAYOUTS) {
      const out = P.turnLayout(c.rows, mode);
      assert.deepEqual(out.slots.map(slotText), c[mode].slots, `${c.name} (${mode})`);
      assert.deepEqual([...out.locate], c[mode].locate, `${c.name} (${mode}) 定位`);
      assert.deepEqual([...out.link], c[mode].link ?? [], `${c.name} (${mode}) 虚线`);
    }
  }
});

test("胶囊跳到每个发送者最近变过的那张卡", () => {
  const out = P.turnLayout(fx.cases[1]!.rows, "locate");
  assert.equal(out.latest.get("ctx:hark"), 5);
});

test("版式认不出按默认, 默认是顶到最新", () => {
  assert.equal(P.turnLayoutOf("locate"), "locate");
  assert.equal(P.turnLayoutOf("wechat"), null);
  assert.equal(P.TURN_LAYOUT_DEFAULT, "latest");
});

test("卡尾小字: 解析只留认得的, 同文只换时间, 最多 8 条", () => {
  assert.deepEqual(P.parseCardTail([{ at: 1, text: "已回复" }, { at: "x", text: "y" }, { at: 2, text: "" }]), [{ at: 1, text: "已回复" }]);
  let card = { state: "done", parts: [] } as Parameters<typeof P.withTail>[0];
  card = P.withTail(card, { at: 1, text: "已回复" });
  card = P.withTail(card, { at: 2, text: "已回复" });
  assert.deepEqual(card.tail, [{ at: 2, text: "已回复" }]);
  for (let i = 0; i < 12; i++) card = P.withTail(card, { at: 10 + i, text: `第 ${i} 条` });
  assert.equal(card.tail!.length, P.MAX_CARD_TAIL);
  const parsed = P.parseMsgCard({ ...card });
  assert.ok(typeof parsed !== "string" && parsed.tail?.length === P.MAX_CARD_TAIL, "parseMsgCard 带上 tail");
});
