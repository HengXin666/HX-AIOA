import assert from "node:assert/strict";
import { test } from "node:test";
import { IDLE_SOURCE, ctxMentionAllows, type Envelope } from "@hx-aioa/protocol";
import { senderUid } from "../src/bots";
import { alertCore } from "../src/ctx/idle-run";

// #2053 (议题 #28282): 调度提醒在两端看起来是主人本人在 @ 人; 它是系统对账, 要以独立的系统身份发, 不带主人的 by, @ 调度方的权限仍按主人算
const OWNER = "u_owner";
const ev = (over: Partial<Envelope>) => ({ id: "e", seq: 1, ts: 0, kind: "event", source: { ...IDLE_SOURCE }, priority: "happening", data: { title: "t" }, ...over }) as Envelope;

test("#2053 调度提醒消息不带主人的 by, 只以来源 system:idle「调度提醒」出现", async () => {
  const saved: { origin: { by?: string; source: { id: string; name: string } }; mentions: string[] }[] = [];
  const core = { pipeline: { fromInput: async (i: { mentions: string[] }, origin: never) => (saved.push({ origin, mentions: i.mentions }), { seq: 28211 }) } } as never;
  const out = await alertCore(core)({ uid: OWNER, room: "100008", to: ["ctx:pm"], items: [], text: "@NeKo-PM 调度提醒 (每半小时对一次账):" });
  assert.deepEqual(out, { sent: true, seq: 28211 });
  assert.equal(saved[0]!.origin.by, undefined, "不冒用主人账号");
  assert.deepEqual([saved[0]!.origin.source.id, saved[0]!.origin.source.name], ["system:idle", "调度提醒"]);
  assert.deepEqual(saved[0]!.mentions, ["ctx:pm"]);
});

test("#2053 不带 by 的调度提醒仍能 @ 叫醒只认颁发者的调度方令牌; 别的系统消息照旧叫不醒", () => {
  const core = { users: { ownerId: () => OWNER }, ctx: { store: { grant: () => null } } } as never;
  const pm = { uid: OWNER, mention: { mode: "self" as const } };
  assert.equal(senderUid(core, ev({})), OWNER, "点名权限按主人算");
  assert.equal(ctxMentionAllows(pm, senderUid(core, ev({}))), true);
  assert.equal(senderUid(core, ev({ source: { id: "system:quota", name: "额度提醒" } })), undefined);
  assert.equal(ctxMentionAllows(pm, senderUid(core, ev({ source: { id: "system:quota", name: "额度提醒" } }))), false);
});
