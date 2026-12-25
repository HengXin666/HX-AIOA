import assert from "node:assert/strict";
import { test } from "node:test";
import { MENTION_ENDED_NAME, MENTION_REASON, bridgeFailReason, ctxMention, ctxSourceId, mentionName, type CtxGrantTarget, type CtxPerm, type EventInput, type MentionDeliveries, type MentionDeliveriesAt, MENTION_STATUS_BATCH_MAX, type Project } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import type { Principal } from "../src/core";
import { ERR_CTX_NO_GATEWAY } from "../src/ctx/constants";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { CtxService } from "../src/ctx/service";
import { DEFAULT_BOOK, say } from "../src/prompts/book";
import { OWNER_UID, call, chatCore, memberWho } from "./chat-core";

// #1578: 一次问多条 @ 的投递状态, 每条同单条接口; 问不到的 seq 不给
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

test("一次问多条: 每条与单条接口一致; 别人发的, 不存在的 seq 不给; 别人问不到; seqs 不对是 400", async () => {
  const t = setup();
  const listen = await t.grant("Claude Code", ["read", "listen", "send"]);
  const ro = await t.grant("读报", ["read"]);
  const a = await t.say(ISSUER, [listen], "@Claude Code 看下");
  const b = await t.say(ISSUER, [listen, ro], "@Claude Code @读报 再看下");
  const other = await t.say(PEER, [listen], "@Claude Code 我的");
  const batch = (who: Principal, q: string) => call(t.core, CTX_GRANT_ROUTES, who, "GET", `/api/v1/chats/${G1}/mentions?seqs=${q}`).catch((e: { status: number }) => ({ status: e.status, body: {} as MentionDeliveriesAt }));
  const r = await batch(memberWho(ISSUER), `${a},${b},${other},999999`);
  assert.equal(r.status, 200);
  const at = (r.body as MentionDeliveriesAt).at;
  assert.deepEqual(Object.keys(at).map(Number).sort((x, y) => x - y), [a, b]);
  for (const s of [a, b]) assert.deepEqual(at[s], ((await t.status(memberWho(ISSUER), s)).body as MentionDeliveries).items, `seq ${s} 同单条`);
  assert.deepEqual((await batch(memberWho(PEER), `${a},${b}`)).body, { at: {} }, "别人发的问不到");
  assert.equal((await batch(memberWho(ISSUER), "")).status, 400);
  assert.equal((await batch(memberWho(ISSUER), Array.from({ length: MENTION_STATUS_BATCH_MAX + 1 }, (_, i) => i + 1).join(","))).status, 400);
});
