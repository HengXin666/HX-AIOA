import assert from "node:assert/strict";
import { test } from "node:test";
import type { EventInput, RouteInfo } from "@hx-aioa/protocol";
import { TIMER_CARD_PREFIX } from "../src/constants";
import { Pipeline } from "../src/pipeline";
import { EventStore } from "../src/store";
import { runTimer } from "../src/timer-jobs";
import { memSql } from "./sql";

// #1166 的补落闹钟 #1350 起整类删掉: 进度卡不再排闹钟; 部署前排下的 card:<id> / card:all 到点直接丢, 不报没人认领
const ROUTE: RouteInfo = { action: "silent", channels: ["ws"], reason: "外接回帖" };
const SOURCE = { id: "ctx:g1", name: "A", type: "agent" };

test("进度卡停住不排任何闹钟; 旧的 card: 闹钟到点被丢掉 (不进插件认领, 不碰库)", async () => {
  const store = new EventStore(memSql(), (fn) => fn());
  const set: string[] = [];
  const p = new Pipeline({} as never, {} as never, store, { rules: async () => [] } as never, {} as never, { deliverEv: () => {}, ownerHides: () => false } as never, { set: async (k: string) => void set.push(k) } as never);
  const card = (text: string) => {
    const input: EventInput = { kind: "event", channel: "r1", dedupeKey: "turn:1", data: { title: text, severity: "normal", card: { state: "going", parts: [{ type: "text", text }] } } as never };
    return p.fromInput(input, { source: SOURCE }, ROUTE);
  };
  await card("a");
  await card("b");
  await card("c");
  assert.deepEqual(set, []);
  const claimed: string[] = [];
  const core = { l2a: { timer: async (n: string) => (claimed.push(n), false) } } as never;
  await runTimer(core, `${TIMER_CARD_PREFIX}all`);
  await runTimer(core, `${TIMER_CARD_PREFIX}e_old`);
  assert.deepEqual(claimed, [], "旧闹钟不交给插件, 也不打没人认领");
});
