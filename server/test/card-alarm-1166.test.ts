import assert from "node:assert/strict";
import { test } from "node:test";
import type { EventInput, RouteInfo } from "@hx-aioa/protocol";
import { TIMER_CARD_PREFIX } from "../src/constants";
import { Pipeline } from "../src/pipeline";
import { EventStore } from "../src/store";
import { memSql } from "./sql";

// #1166: 进度卡补落库走 DO 共用闹钟, 不再挂 60 秒 setTimeout 挡住 Hub 休眠
const ROUTE: RouteInfo = { action: "silent", channels: ["ws"], reason: "外接回帖" };
const SOURCE = { id: "ctx:g1", name: "A", type: "agent" };

test("进度卡停住: 排一个 card:<id> 闹钟 (不重复排), 到点补落内存里的最新版; 休眠丢了内存就不补 (#1166)", async () => {
  const store = new EventStore(memSql(), (fn) => fn());
  const set: [string, number, boolean | undefined][] = [];
  const timers = { set: async (name: string, due: number, keep?: boolean) => void set.push([name, due, keep]) };
  const p = new Pipeline({} as never, {} as never, store, { rules: async () => [] } as never, {} as never, { deliverEv: () => {}, ownerHides: () => false } as never, timers as never);
  const card = (text: string) => {
    const input: EventInput = { kind: "event", channel: "r1", dedupeKey: "turn:1", data: { title: text, severity: "normal", card: { state: "going", parts: [{ type: "text", text }] } } as never };
    return p.fromInput(input, { source: SOURCE }, ROUTE);
  };
  const first = await card("a");
  await card("b");
  await card("c");
  assert.equal(set.length, 1, "同一张卡只排一次");
  assert.equal(set[0]![0], TIMER_CARD_PREFIX + "all", "全卡共用一个补落闹钟 (#1342)");
  assert.equal(set[0]![2], true, "已有更早的不推迟");
  assert.equal((store.since(0, 10)[0]?.data as { title?: string }).title, "a");
  await p.flushHeld("all");
  assert.equal((store.since(0, 10)[0]?.data as { title?: string }).title, "c", "到点补落最新版");
  await card("d");
  assert.equal(set.length, 2, "补落后再停住会再排");
  const fresh = new Pipeline({} as never, {} as never, store, { rules: async () => [] } as never, {} as never, {} as never, timers as never);
  await fresh.flushHeld(first.id);
  assert.equal((store.since(0, 10)[0]?.data as { title?: string }).title, "c", "新实例 (休眠后) 内存里没有就不补");
});
