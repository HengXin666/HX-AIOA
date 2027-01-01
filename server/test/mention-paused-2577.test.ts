import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { DISPATCH_PAUSED_TEXT, MENTION_REASON, MENTION_STATE_LABEL, SETTING_DISPATCH_PAUSED, ctxMention, mentionPending, mentionStatusLine, type EventInput, type MentionDeliveries, type Project } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { CtxService } from "../src/ctx/service";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { OWNER_UID, call, chatCore, memberWho } from "./chat-core";

// #2577: 急停 (dispatch.paused) 开着时群里 @ 云 Agent 被拦下, 投递状态是 "已拦下 · 派活已暂停", 不再显示 已转发
const WS = "w:team";
const G1 = "1001";
const ISSUER = "u_in";
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const proj: Project = { id: "j:a", workspace: WS, name: "j:a", access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 };
const KT = new URL("../../client/android/app/src/proto/kotlin/com/hengxin/aioa/proto/Mentions.kt", import.meta.url);

function setup(settings: Record<string, unknown>) {
  const t = chatCore([ISSUER]);
  const ctx = new CtxService(t.sql, null, () => t.core);
  Object.assign(t.core, { ctx, config: { settings: async () => settings } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  t.projects.joinWorkspace(WS, ISSUER, "member");
  t.projects.ensureProject(proj);
  t.projects.place(G1, "j:a", 0);
  const grant = async (name: string, target: boolean) => {
    const r = await ctx.store.issue(ISSUER, { kind: "cloud-user", name, scope: { kind: "room", channel: G1 }, perms: target ? ["read"] : ["read", "listen"], ttlMs: 86_400_000 });
    const g = ctx.store.grant(r.grant.id)!;
    if (target) ctx.store.update({ ...g, target: { gateway: "gw", agentId: "a1", accountId: "acc" } });
    ctx.store.join(ctx.store.grant(g.id)!);
    return g.id;
  };
  const say = async (ids: string[], text: string) => {
    const input = messageInput({ text }) as EventInput;
    Object.assign(input, { channel: G1, mentions: ids.map(ctxMention) });
    const ev = await t.core.pipeline.fromInput(input, { source: { id: `user:${ISSUER}`, name: ISSUER, type: "user" }, by: ISSUER } as never, ROUTE_ROOM);
    await new Promise((r) => setTimeout(r, 30));
    return (ev as { seq: number }).seq;
  };
  const status = async (seq: number) => ((await call(t.core, CTX_GRANT_ROUTES, memberWho(ISSUER), "GET", `/api/v1/chats/${G1}/mentions/${seq}`)).body as MentionDeliveries).items;
  return { ...t, ctx, grant, say, status, settings };
}

test("急停开着 @ 云 Agent: 投递状态是 已拦下 · 派活已暂停, 群里留提示; 关掉急停后这条仍是已拦下", async () => {
  const t = setup({ [SETTING_DISPATCH_PAUSED]: true });
  const cloud = await t.grant("云助手", true);
  const listen = await t.grant("Codex", false);
  const seq = await t.say([cloud, listen], "@云助手 @Codex 再看一眼白屏");
  const items = await t.status(seq);
  assert.deepEqual(items.map((d) => [d.name, d.state, d.reason]), [
    ["云助手", "paused", MENTION_REASON.paused],
    ["Codex", "paused", MENTION_REASON.paused],
  ]);
  assert.equal(mentionStatusLine(items[0]!), "已拦下 · 派活已暂停");
  assert.equal(mentionPending(items[0]!), false, "已拦下不再变, 端上不等推送");
  const row = t.ctx.store.bridgeOf(cloud, seq);
  assert.equal(row?.hold, "paused", "拦下落成带 hold 的转发行 (#2605), 没有真转发");
  assert.equal(row?.state, "failed");
  assert.equal(row?.mid, "");
  const notice = (await t.core.store.groupBefore(G1, Number.MAX_SAFE_INTEGER, 20)).filter((e) => JSON.stringify(e.data ?? {}).includes(DISPATCH_PAUSED_TEXT));
  assert.equal(notice.length, 2, "两个被拦的各留一条静音提示");
  delete t.settings[SETTING_DISPATCH_PAUSED];
  assert.deepEqual((await t.status(seq)).map((d) => d.state), ["paused", "paused"], "恢复后被拦的那条仍是已拦下, 不翻成正在转发");
});

test("急停关着: 桥接照常去转发 (这里没装网关所以送达失败), 不出已拦下", async () => {
  const t = setup({});
  const cloud = await t.grant("云助手", true);
  const seq = await t.say([cloud], "@云助手 看下");
  const [d] = await t.status(seq);
  assert.equal(d?.state, "failed");
  assert.notEqual(d?.reason, MENTION_REASON.paused);
});

test("已拦下文案: 安卓 MentionState.PAUSED 与协议逐字一致", () => {
  const kt = readFileSync(KT, "utf8");
  const m = kt.match(/PAUSED\("(\w+)", "([^"]+)"\)/);
  assert.deepEqual(m?.slice(1), ["paused", MENTION_STATE_LABEL.paused]);
  assert.equal(MENTION_STATE_LABEL.paused, "已拦下 · 派活已暂停");
});
