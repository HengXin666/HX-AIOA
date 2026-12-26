import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_SOURCE_TYPE, ctxMention, type CtxGrantTarget, type EventInput, type Project } from "@hx-aioa/protocol";
import { messageInput } from "../src/api-events";
import { CtxService } from "../src/ctx/service";
import { receiptStatsLoad } from "../src/ctx/receipt-stats";
import { OWNER_UID, chatCore } from "./chat-core";
import { memSql } from "./sql";

// 回执观测读行 (#21443 满载排行): 原来每次把 3 天内落定的转发行整窗读一遍, 再按去重键逐个查回执;
// 改后落定行跟着写入留在内存, 找到的回执记在内存: 同一实例第二次起只读漏发回合的原消息; 换实例 (冷唤醒) 头一次照旧整窗读
const WS = "w:team";
const G1 = "1001";
const ISSUER = "u_in";
const TARGET: CtxGrantTarget = { gateway: "gw", agentId: "a1", accountId: "acc", projectId: "p1" };
const ROUTE_ROOM = { action: "push", channels: ["ws"], reason: "测试" } as const;
const proj = (id: string): Project => ({ id, workspace: WS, name: id, access: "workspace", status: "active", createdBy: OWNER_UID, created: 1, ord: 0 });
const tick = () => new Promise((r) => setTimeout(r, 20));
const TURNS = 30;

// 只数 SELECT 返回的行 (近似 CF rowsRead): 同一句多跑一遍拿行数, 返回原样的游标
function counting(sql: SqlStorage) {
  const n = { bridge: 0, receipt: 0, all: 0, seq: 0 };
  const exec = sql.exec.bind(sql);
  (sql as { exec: SqlStorage["exec"] }).exec = ((q: string, ...b: unknown[]) => {
    if (/^\s*SELECT\b/i.test(q)) {
      const k = exec(q, ...b).toArray().length;
      n.all += k;
      if (/\bFROM ctx_bridge\b/i.test(q)) n.bridge += k;
      if (/\bWHERE dedupe = \?/i.test(q)) n.receipt += k;
      if (/FROM ev WHERE seq = \?/.test(q)) n.seq += k;
    }
    return exec(q, ...b);
  }) as SqlStorage["exec"];
  return { n, reset: () => Object.assign(n, { bridge: 0, receipt: 0, all: 0, seq: 0 }) };
}

function setup(sql: SqlStorage) {
  const t = chatCore([ISSUER], sql);
  const host = { acceptWebSocket() {}, getWebSockets: () => [] };
  const ctx = new CtxService(t.sql, host as never, () => t.core);
  let n = 0;
  const gateway = { plugin: "test", run: async () => ({ accountId: "acc", projectId: "p1", messageId: `m${++n}` }) };
  Object.assign(t.core, { ctx, config: { settings: async () => ({}) }, presence: { sent() {}, polled() {}, typed() {}, touch() {} }, l2a: { aspects: (p: string) => (p === "agent.session.send" ? [gateway] : []) } });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  // 派活的 Agent 发的 @ (#1784: 回执只给 Agent)
  const say = async (id: string, text: string, from: string) => {
    const input = messageInput({ text }) as EventInput;
    Object.assign(input, { channel: G1, mentions: [ctxMention(id)], hop: 1 });
    const ev = await t.core.pipeline.fromInput(input, { source: { id: ctxMention(from), name: "PM", type: "ctx" } } as never, ROUTE_ROOM);
    await tick();
    return (ev as { seq: number }).seq;
  };
  const stats = async () => {
    const now = Date.now();
    return (await receiptStatsLoad(t.core, { uid: OWNER_UID, since: now - 86_400_000, now })).agents[0]!;
  };
  return { ...t, ctx, say, stats, next: () => n + 1 };
}

test("回执观测: 同一实例第二次起不再整窗读落定行与回执, 新落定的回合与漏发照算; 换实例头一次整窗读", async () => {
  const base = memSql();
  const c = counting(base);
  const t = setup(base);
  t.projects.ensureWorkspace({ id: WS, name: "团队", createProject: "anyone", builtin: false, ord: 1 });
  t.projects.joinWorkspace(WS, ISSUER, "member");
  t.projects.ensureProject(proj("j:a"));
  t.projects.place(G1, "j:a", 0);
  const r = await t.ctx.store.issue(ISSUER, { kind: "cloud-user", name: "Hark", product: "hark", scope: { kind: "room", channel: G1 }, perms: ["read"], mention: { mode: "all" }, ttlMs: 86_400_000 } as never);
  const hark = r.grant.id;
  t.ctx.store.update({ ...t.ctx.store.grant(hark)!, target: TARGET });
  t.ctx.store.join(t.ctx.store.grant(hark)!);
  const pm = (await t.ctx.store.issue(ISSUER, { kind: "local", name: "PM", scope: { kind: "room", channel: G1 }, perms: ["read", "send", "listen"], mention: { mode: "all" }, ttlMs: 86_400_000 } as never)).grant.id;
  t.ctx.store.join(t.ctx.store.grant(pm)!);
  c.reset();
  for (let i = 1; i <= TURNS; i++) {
    await t.say(hark, `@Hark ${i}`, pm);
    await t.ctx.bridged("gw", `m${i}`, [{ type: "markdown", text: "好" }], true);
    await t.ctx.bridgeEnd("gw", `m${i}`);
  }
  await tick();
  console.log(`回调 ${TURNS} 回合 按 seq 单查读 ${c.n.seq} 行`);

  c.reset();
  const first = await t.stats();
  const cold = { ...c.n };
  c.reset();
  const again = await t.stats();
  const warm = { ...c.n };
  console.log(`回执观测 ${TURNS} 个回合: 头一次读转发行 ${cold.bridge} 行 回执 ${cold.receipt} 行 共 ${cold.all} 行; 第二次 ${warm.bridge} / ${warm.receipt} / ${warm.all} 行`);
  assert.deepEqual([first.turns, first.receipts, first.missed], [TURNS, TURNS, []]);
  assert.deepEqual(again, first);
  assert.equal(warm.bridge, 0);
  assert.equal(warm.receipt, 0);
  assert.ok(warm.all * 5 <= cold.all, `第二次 ${warm.all} 行, 头一次 ${cold.all} 行`);

  // 新回合 (照常回执) 与一个漏发 (绕过落定只改表): 内存跟着写入, 只多读漏发那条原消息
  await t.say(hark, "@Hark 新", pm);
  await t.ctx.bridged("gw", `m${TURNS + 1}`, [{ type: "markdown", text: "好" }], true);
  await t.ctx.bridgeEnd("gw", `m${TURNS + 1}`);
  const lost = await t.say(hark, "@Hark 漏", pm);
  await t.ctx.bridged("gw", `m${TURNS + 2}`, [{ type: "markdown", text: "好" }], true);
  t.ctx.store.bridgeEnd(t.ctx.store.bridgeByMid("gw", `m${TURNS + 2}`)!);
  await tick();
  c.reset();
  const later = await t.stats();
  assert.deepEqual([later.turns, later.receipts, later.missed], [TURNS + 2, TURNS + 1, [lost]]);
  assert.equal(c.n.bridge, 0, "落定行跟着写入, 不回库读");

  // 换实例 (冷唤醒): 同库, 结果一样
  const t2 = setup(base);
  const coldAgain = await t2.stats();
  assert.deepEqual([coldAgain.turns, coldAgain.receipts, coldAgain.missed], [TURNS + 2, TURNS + 1, [lost]]);
});
