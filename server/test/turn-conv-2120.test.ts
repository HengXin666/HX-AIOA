import assert from "node:assert/strict";
import { test } from "node:test";
import { parseMsgCard, turnApply, type CtxGrant } from "@hx-aioa/protocol";
import { turnConv } from "../src/ctx/send";

// #2120 一: 回合卡盖上这一回合送进的网关会话, 换号后旧卡仍回原来那段
const target = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p1" };
const grant = (scope: "room" | "workspace", t = target) => ({ id: "ctx_1", scope: scope === "room" ? { kind: "room", channel: "g1" } : { kind: "workspace", workspace: "w" }, target: t }) as unknown as CtxGrant;
const core = (s: { accountId: string; projectId: string } | null) => ({ ctx: { store: { session: () => s } } }) as never;

test("看对话 (#2120 一): 范围令牌盖接入目标; 自开会话的盖本群会话, 会话还没开先只盖账号, 开了再补", () => {
  assert.deepEqual(turnConv(core(null), grant("room"), "g1"), { conv: { grant: "ctx_1", gateway: "gw", accountId: "acc", projectId: "p1" } });
  const early = turnConv(core(null), grant("workspace"), "g1").conv;
  assert.deepEqual(early, { grant: "ctx_1", gateway: "gw", accountId: "acc" });
  assert.deepEqual(turnConv(core({ accountId: "acc", projectId: "s7" }), grant("workspace"), "g1", early).conv, { ...early, projectId: "s7" });
  assert.deepEqual(turnConv(core(null), grant("room", { gateway: "gw" } as never), "g1"), {}, "没接网关账号不盖");
});

test("看对话 (#2120 一): 已盖的不改, 换号 / 改目标后旧卡仍是原来那段; 卡上 conv 能解析回来", () => {
  const had = { grant: "ctx_1", gateway: "gw", accountId: "acc", projectId: "p1" };
  const moved = grant("room", { ...target, accountId: "acc2", projectId: "p9" });
  assert.deepEqual(turnConv(core(null), moved, "g1", had).conv, had);
  assert.deepEqual(turnConv(core(null), moved, "g1", { grant: "ctx_1", gateway: "gw", accountId: "acc" }).conv, { grant: "ctx_1", gateway: "gw", accountId: "acc" }, "换了账号不拿新会话补旧卡");
  const card = turnApply(null, { op: "append", parts: [{ type: "markdown", text: "好" }] }, { title: "t", who: "ctx:ctx_1", at: 1, src: 5, conv: had }, 2);
  assert.deepEqual(parseMsgCard(JSON.parse(JSON.stringify(card)))?.face?.conv, had);
  assert.equal(parseMsgCard({ ...card, face: { ...card.face, conv: { grant: "x" } } })?.face?.conv, undefined, "缺字段的 conv 丢掉");
});
