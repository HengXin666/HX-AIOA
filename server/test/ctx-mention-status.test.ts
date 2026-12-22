import assert from "node:assert/strict";
import { test } from "node:test";
import { MENTION_ENDED_NAME, MENTION_REASON, bridgeFailReason, ctxMention, ctxSourceId, mentionName, type CtxGrantTarget, type CtxPerm, type EventInput, type MentionDeliveries, type Project } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import type { Principal } from "../src/core";
import { ERR_CTX_NO_GATEWAY } from "../src/ctx/constants";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { CtxService } from "../src/ctx/service";
import { DEFAULT_BOOK, say } from "../src/prompts/book";
import { OWNER_UID, call, chatCore, memberWho } from "./chat-core";

// #661: 群里 @ 外接 Agent 后, 发消息的人看得到每个 @ 送没送到与原因
const WS = "w:team";
const G1 = "1001";
const ISSUER = "u_in";
const PEER = "u_two";
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const proj: Project = { id: "j:a", workspace: WS, name: "j:a", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 };

function setup() {
  const t = chatCore([ISSUER, PEER]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  for (const u of [ISSUER, PEER]) t.projects.joinWorkspace(WS, u, "member");
  t.projects.ensureProject(proj);
  t.projects.place(G1, "j:a", 0);
  const grant = async (name: string, perms: CtxPerm[], extra: { target?: CtxGrantTarget; joined?: boolean } = {}) => {
    const r = await ctx.store.issue(ISSUER, { kind: "cloud-user", name, scope: { kind: "room", channel: G1 }, perms, ttlMs: 86_400_000 });
    const g = ctx.store.grant(r.grant.id)!;
    if (extra.target) ctx.store.update({ ...g, target: extra.target });
    if (extra.joined !== false) ctx.store.join(ctx.store.grant(g.id)!);
    return g.id;
  };
  const say = async (from: string, ids: string[], text: string) => {
    const input = messageInput({ text }) as EventInput;
    Object.assign(input, { channel: G1, mentions: ids.map(ctxMention) });
    const ev = await t.core.pipeline.fromInput(input, { source: { id: `user:${from}`, name: from, type: "user" }, by: from } as never, ROUTE_ROOM);
    // 转发在落库后异步走 (先过调度切点), 等它落定再查
    await new Promise((r) => setTimeout(r, 20));
    return (ev as { seq: number }).seq;
  };
  const status = (who: Principal, seq: number) => call(t.core, CTX_GRANT_ROUTES, who, "GET", `/api/v1/chats/${G1}/mentions/${seq}`).catch((e: { status: number }) => ({ status: e.status, body: {} as MentionDeliveries }));
  return { ...t, ctx, grant, say, status };
}

// Hark 2 接了网关是桥接 (#672), 这里没装网关所以转发失败; 桥接的完整往来见 ctx-bridge.test.ts
test("投递状态: 只读 / 桥接转发失败 / 没接入 / 不收这人的 @ 是失败带原因, 送达记录到了是已送达, 没人取是等它来取", async () => {
  const t = setup();
  const listen = await t.grant("Claude Code", ["read", "listen", "send"]);
  const hark = await t.grant("Hark 2", ["read"], { target: { gateway: "gw", agentId: "a1", accountId: "acc" } });
  const ro = await t.grant("读报", ["read"]);
  const pending = await t.grant("Muse", ["read", "listen"], { joined: false });
  const seq = await t.say(ISSUER, [listen, hark, ro, pending], "@Claude Code @Hark 2 @读报 @Muse 看下");
  const r = await t.status(memberWho(ISSUER), seq);
  assert.equal(r.status, 200);
  const by = Object.fromEntries((r.body as MentionDeliveries).items.map((d) => [d.name, `${d.state} ${d.reason ?? ""}`.trim()]));
  assert.deepEqual(by, {
    "Claude Code": `waiting ${MENTION_REASON.waiting}`,
    "Hark 2": `failed ${bridgeFailReason("sendFail", ERR_CTX_NO_GATEWAY)}`,
    读报: `failed ${MENTION_REASON.readonly}`,
    Muse: `failed ${MENTION_REASON.pending}`,
  });
  t.ctx.delivered(t.ctx.store.grant(listen)!, t.store.bySeq(seq)!);
  const after = (await t.status(memberWho(ISSUER), seq)).body as MentionDeliveries;
  assert.equal(after.items.find((d) => d.name === "Claude Code")?.state, "delivered");
});

test("投递状态: 别人的 @ 不收时写不收你的 @; 只有发消息的人能查; 派 issue 的不给", async () => {
  const t = setup();
  const listen = await t.grant("Codex", ["read", "listen"]);
  const seq = await t.say(PEER, [listen], "@Codex 帮看");
  const mine = (await t.status(memberWho(PEER), seq)).body as MentionDeliveries;
  assert.deepEqual(mine.items.map((d) => [d.state, d.reason]), [["failed", MENTION_REASON.denied]]);
  assert.equal((await t.status(memberWho(ISSUER), seq)).status, 403, "不是自己发的不给看");
  const cmd = await t.say(ISSUER, [listen], "@Codex 做 #12");
  assert.deepEqual(((await t.status(memberWho(ISSUER), cmd)).body as MentionDeliveries).items, []);
});

test("代发的接入说明照令牌实际行为写 (#661): 收 @ 才写怎么收, 别人的 @ 也送到时不写别人不会派任务, 没归档不写归档", () => {
  const base = { name: "Codex", scope: "群 产品群", base: "https://aioa.test", token: "ctx_x", install: "装", roomId: "1001" };
  const ro = say(DEFAULT_BOOK, "agent-connect-deliver", base);
  assert.match(ro, /需求只来自我在这个对话里说的话/);
  assert.match(ro, /只读的上下文, 用来了解背景; 群里其他人不会通过群给你派任务。/);
  assert.doesNotMatch(ro, /ctx listen|归档|转到这个对话/);
  const all = say(DEFAULT_BOOK, "agent-connect-deliver", { ...base, listen: "1", others: "1", mention: "群里任何人" });
  assert.match(all, /- 群里 @ 你: 群里任何人的 @ 会送到你, 用 `hxaioa ctx listen --poll --timeout 100` 收/);
  assert.doesNotMatch(all, /群里其他人不会/);
});

// #671: 令牌结束后状态行的名字从本群它留下的发言取, 取不到给空 (两端显示 "已结束的 Agent"), 不再回令牌 id
test("令牌结束 (#671): 名字取它在本群留下的发言的来源名; 没发过言给空, 两端按 mentionName 显示已结束的 Agent; 不出现令牌 id", async () => {
  const t = setup();
  const spoke = await t.grant("Claude Code", ["read", "listen", "send"]);
  const silent = await t.grant("Muse", ["read", "listen"]);
  t.store.put({ id: `joined_${spoke}`, seq: 0, ts: Date.now(), kind: "event", channel: G1, source: { id: ctxSourceId(spoke), name: "Claude Code", type: "ctx" }, priority: "happening", data: { title: "Claude Code 已接入", severity: "normal" } } as never);
  const seq = await t.say(ISSUER, [spoke, silent], "@Claude Code @Muse 实测 #661 投递状态, 请忽略");
  for (const id of [spoke, silent]) assert.ok(t.ctx.store.revoke(ISSUER, id));
  const r = await t.status(memberWho(ISSUER), seq);
  assert.equal(r.status, 200);
  const items = (r.body as MentionDeliveries).items;
  assert.deepEqual(items.map((d) => [d.id, d.name, d.state, d.reason]), [
    [ctxMention(spoke), "Claude Code", "failed", MENTION_REASON.gone],
    [ctxMention(silent), "", "failed", MENTION_REASON.gone],
  ]);
  assert.ok(!JSON.stringify(items.map((d) => d.name)).includes("ctx_"), "名字里没有令牌 id");
  assert.deepEqual(items.map(mentionName), ["Claude Code", MENTION_ENDED_NAME]);
  assert.equal(mentionName({ id: ctxMention(spoke), name: spoke }), MENTION_ENDED_NAME, "老服务端给回令牌 id 时两端也不显示 id");
});
