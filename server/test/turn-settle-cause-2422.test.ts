import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_SOURCE_TYPE, ctxMention, type CtxGrantTarget, type EventInput, type Project } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { CtxService } from "../src/ctx/service";
import { eventText } from "../src/event-text";
import { OWNER_UID, chatCore } from "./chat-core";

// 回合落定不再算完成 (#2422): 只回 "好的" 就停下的回合, 卡头写已停下加落定原因, 回执写已停下, 原因与无交付物; 带 PR 链接的回执列交付
const WS = "w:team";
const G1 = "1001";
const ISSUER = "u_in";
const TARGET: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p1" };
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const tick = () => new Promise((r) => setTimeout(r, 20));

function setup() {
  const t = chatCore([ISSUER]);
  const host = { acceptWebSocket: () => undefined, getWebSockets: () => [] };
  const ctx = new CtxService(t.sql, host as never, () => t.core);
  let n = 0;
  const gateway = { plugin: "test", run: async () => ({ accountId: "acc", projectId: "p1", messageId: `m${++n}` }) };
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, presence: { sent() {}, polled() {}, typed() {}, touch() {} }, l2a: { aspects: (p: string) => (p === "agent.session.send" ? [gateway] : []) } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  t.projects.joinWorkspace(WS, ISSUER, "member");
  t.projects.ensureProject({ id: "j:a", workspace: WS, name: "j:a", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 } as Project);
  t.projects.place(G1, "j:a", 0);
  const issue = async (name: string, perms: ("read" | "send" | "listen")[], target?: CtxGrantTarget) => {
    const r = await ctx.store.issue(ISSUER, { kind: target ? "cloud-user" : "local", name, ...(target ? { product: "hark" } : {}), scope: target ? { kind: "room", channel: G1 } : { kind: "workspace", id: WS }, perms, mention: { mode: "all" }, ttlMs: 86_400_000 } as never);
    const g = ctx.store.grant(r.grant.id)!;
    if (target) ctx.store.update({ ...g, target });
    ctx.store.join(ctx.store.grant(g.id)!);
    return g.id;
  };
  const say = async (ids: string[], text: string, from: string) => {
    const input = messageInput({ text }) as EventInput;
    Object.assign(input, { channel: G1, mentions: ids.map(ctxMention), hop: 1 });
    const ev = await t.core.pipeline.fromInput(input, { source: { id: ctxMention(from), name: from, type: CTX_SOURCE_TYPE } } as never, ROUTE_ROOM);
    await tick();
    return (ev as { seq: number }).seq;
  };
  const card = (gid: string, seq: number) => t.core.store.byDedupe(`${ctxMention(gid)}|bridge:${seq}`);
  return { ...t, ctx, issue, say, card };
}

test("只回好的就停下: 卡头已停下 · 安静 2 分钟, 回执写已停下, 原因与无交付物, 不写已完成", async () => {
  const t = setup();
  const hark = await t.issue("Hark", ["read"], TARGET);
  const pm = await t.issue("PM", ["read", "send", "listen"]);
  const seq = await t.say([hark], "@Hark 修一下登录", pm);
  await t.ctx.bridged("gw", "m1", [{ type: "markdown", text: "好的" }], true);
  await t.ctx.bridgeEnd("gw", "m1", "done", undefined, "", "idle2m");
  await tick();
  const c = (await t.card(hark, seq))!;
  assert.equal(c.data.card?.state, "done");
  assert.equal(c.data.card?.cause, "idle2m");
  assert.equal(c.data.card?.face?.state.label, "已停下 · 安静 2 分钟");
  const text = eventText(c);
  assert.match(text, /Hark 已停下 \(安静 2 分钟\) · 用时 1 分/);
  assert.match(text, /交付: 无交付物/);
  assert.doesNotMatch(text, /已完成/);
});

test("回合卡里有 PR 链接: 回执的交付列出链接, 网关说完了的写网关说已结束", async () => {
  const t = setup();
  const hark = await t.issue("Hark", ["read"], TARGET);
  const pm = await t.issue("PM", ["read", "send", "listen"]);
  const seq = await t.say([hark], "@Hark 修一下登录", pm);
  await t.ctx.bridged("gw", "m1", [{ type: "markdown", text: "改好了 https://github.com/o/r/pull/12" }, { type: "markdown", text: "等 CI" }], true);
  await t.ctx.bridgeEnd("gw", "m1", "done", undefined, "", "final");
  await tick();
  const text = eventText((await t.card(hark, seq))!);
  assert.match(text, /Hark 已停下 \(网关说已结束\)/);
  assert.match(text, /交付: https:\/\/github\.com\/o\/r\/pull\/12/);
});
