import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { MENTION_REASON, PATH_CTX_GRANT_RESEND, RESEND_ACTION, RESEND_NONE, RESEND_PAUSED, SETTING_DISPATCH_PAUSED, ctxMention, type CtxGrantRelinked, type EventInput, type MentionDeliveries, type Project } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { CtxService } from "../src/ctx/service";
import { CTX_GRANT_ROUTES } from "../src/ctx/grants-api";
import { CTX_RELINK_ROUTES } from "../src/ctx/relink";
import { dropHold } from "../src/ctx/dispatch-gate";
import { DAY_SQL } from "../src/ctx/dispatch-stats";
import { OWNER_UID, call, chatCore, memberWho } from "./chat-core";

// #2605: 急停拦下的 @ 落在 ctx_bridge.hold, 重启 (内存那份没了) 后仍是 已拦下; 不自动重发, 主人点 "重发": 急停开着 409, 关了重走转发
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
  return { ...t, ctx, settings };
}

async function cloudAndSay(t: ReturnType<typeof setup>) {
  const r = await t.ctx.store.issue(ISSUER, { kind: "cloud-user", name: "云助手", scope: { kind: "room", channel: G1 }, perms: ["read"], ttlMs: 86_400_000 });
  const g = t.ctx.store.grant(r.grant.id)!;
  t.ctx.store.update({ ...g, target: { gateway: "gw", agentId: "a1", accountId: "acc" } });
  t.ctx.store.join(t.ctx.store.grant(g.id)!);
  const input = messageInput({ text: "@云助手 再看一眼白屏" }) as EventInput;
  Object.assign(input, { channel: G1, mentions: [ctxMention(g.id)] });
  const ev = await t.core.pipeline.fromInput(input, { source: { id: `user:${ISSUER}`, name: ISSUER, type: "user" }, by: ISSUER } as never, ROUTE_ROOM);
  await new Promise((res) => setTimeout(res, 30));
  return { gid: g.id, seq: (ev as { seq: number }).seq };
}

const status = async (t: ReturnType<typeof setup>, seq: number) => ((await call(t.core, CTX_GRANT_ROUTES, memberWho(ISSUER), "GET", `/api/v1/chats/${G1}/mentions/${seq}`)).body as MentionDeliveries).items[0];
// 路由抛 ApiFail 由外层 http 转成响应, 这里照样折成 { status, body }
const resend = (t: ReturnType<typeof setup>, gid: string, seq: number) =>
  call(t.core, CTX_RELINK_ROUTES, memberWho(ISSUER), "POST", PATH_CTX_GRANT_RESEND.replace("{id}", gid), { channel: G1, seq }).catch((e: { status?: number; message?: string }) => ({ status: e.status ?? 500, body: { error: e.message } as Record<string, unknown> }));

test("拦下落库: 内存那份没了 (重启) 也读成 已拦下, 带 retry=resend; 表里只多一列, 行是 failed", async () => {
  const t = setup({ [SETTING_DISPATCH_PAUSED]: true });
  const { gid, seq } = await cloudAndSay(t);
  dropHold(gid, seq); // 模拟重启: 内存记录没了
  const cols = t.sql.exec<{ name: string }>("PRAGMA table_info(ctx_bridge)").toArray().map((c) => c.name);
  assert.ok(cols.includes("hold"), "ctx_bridge 加了 hold 列");
  assert.equal(t.sql.exec<{ n: number }>("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name LIKE 'ctx_hold%'").one().n, 0, "不加新表");
  delete t.settings[SETTING_DISPATCH_PAUSED]; // 重启后急停已关, 老逻辑会回到 正在转发
  const d = await status(t, seq);
  assert.equal(d?.state, "paused");
  assert.equal(d?.reason, MENTION_REASON.paused);
  assert.equal(d?.retry, "resend");
});

test("重发: 急停开着 409, 没被拦下的 409; 关了重走转发, 拦下记录清掉 (这里没装网关所以转发失败)", async () => {
  const t = setup({ [SETTING_DISPATCH_PAUSED]: true });
  const { gid, seq } = await cloudAndSay(t);
  let r = await resend(t, gid, seq);
  assert.equal(r.status, 409);
  assert.ok(JSON.stringify(r.body).includes(RESEND_PAUSED));
  delete t.settings[SETTING_DISPATCH_PAUSED];
  r = await resend(t, gid, seq);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal((r.body as CtxGrantRelinked).ok, false, "没装网关, 转发失败并回原因");
  const row = t.ctx.store.bridgeOf(gid, seq);
  assert.equal(row?.hold ?? "", "", "重发后不再是拦下行");
  const d = await status(t, seq);
  assert.notEqual(d?.state, "paused");
  assert.notEqual(d?.retry, "resend");
  r = await resend(t, gid, seq);
  assert.equal(r.status, 409);
  assert.ok(JSON.stringify(r.body).includes(RESEND_NONE));
});

test("拦下行没派出去: 不算最近一回合 (人员池 / 桥接监控), 不进派活统计 / 没接成 / 回执观测, 每日汇总也不计", async () => {
  const t = setup({ [SETTING_DISPATCH_PAUSED]: true });
  const { gid, seq } = await cloudAndSay(t);
  assert.equal(t.ctx.store.bridgeOf(gid, seq)?.hold, "paused");
  assert.equal(t.ctx.store.bridgeLatestMany([gid]).get(gid), undefined, "内存里的最近一回合不算拦下行");
  assert.ok(!t.ctx.store.settledLong(0).some((r) => r.gid === gid), "统计读的落定行滤掉拦下行");
  const day = t.sql.exec<{ gid: string }>(DAY_SQL, 0, 0, Number.MAX_SAFE_INTEGER, 0, Number.MAX_SAFE_INTEGER).toArray();
  assert.ok(!day.some((r) => r.gid === gid), "每日汇总 hold = ''");
  const cold = new CtxService(t.sql, null, () => t.core); // 换实例: 冷读库里的最近一回合
  assert.equal(cold.store.bridgeLatestMany([gid]).get(gid), undefined, "冷读也跳过拦下行");
});

test("安卓 Mentions.kt 认 resend 与 重发 文案", () => {
  const kt = readFileSync(KT, "utf8");
  assert.ok(kt.includes('"resend"'));
  assert.ok(kt.includes(`"${RESEND_ACTION}"`));
});
