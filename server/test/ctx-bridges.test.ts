// #998 片5 桥接 Agent 监控: 状态判定各一例, 接口只列颁发人没过期的桥接令牌
import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_BRIDGE_TIMEOUT_MS, ctxBridgeState, type CtxBridgeRow, type CtxBridges, type CtxGrant } from "@hx-aioa/protocol";
import { bridges } from "../src/ctx/bridges";
import { ApiFail } from "../src/http";
import { CtxStore } from "../src/ctx/store";
import { memSql } from "./sql";

const NOW = 1_800_000_000_000;
const row = (state: CtxBridgeRow["state"], at: number, extra: Partial<CtxBridgeRow> = {}): CtxBridgeRow => ({ state, at, done: 0, reason: "", ...extra });

test("状态: 待确认 / 进行中 / 超时未回复 / 异常 / 空闲", () => {
  assert.deepEqual(ctxBridgeState({ delivered: NOW - 5 }, null, NOW), { state: "pending", reason: "接入说明已送达, 还没报到" });
  assert.deepEqual(ctxBridgeState({}, null, NOW).state, "pending");
  const joined = { joined: NOW - 60_000, delivered: NOW - 90_000 };
  assert.deepEqual(ctxBridgeState(joined, row("forwarded", NOW - 60_000, { live: "正在读代码" }), NOW), { state: "working", reason: "正在读代码" });
  assert.deepEqual(ctxBridgeState(joined, row("watching", NOW - 120_000, { done: NOW - 30_000 }), NOW).state, "working");
  assert.deepEqual(ctxBridgeState(joined, row("queued", NOW - 10, { live: "排队中 第2" }), NOW), { state: "working", reason: "排队中 第2" });
  assert.deepEqual(ctxBridgeState(joined, row("forwarded", NOW - CTX_BRIDGE_TIMEOUT_MS - 1), NOW), { state: "timeout" });
  assert.deepEqual(ctxBridgeState(joined, row("failed", NOW - 10, { done: NOW - 5, reason: "转给它失败 (额度用完)" }), NOW), { state: "error", reason: "转给它失败 (额度用完)" });
  assert.deepEqual(ctxBridgeState(joined, row("replied", NOW - 600_000, { done: NOW - 500_000 }), NOW), { state: "idle" });
  assert.deepEqual(ctxBridgeState(joined, null, NOW), { state: "idle" });
});

const ISSUER = "u_in";
const base = (id: string, extra: Partial<CtxGrant>): CtxGrant => ({ id, name: id, uid: ISSUER, kind: "cloud-user", scope: { kind: "room", channel: "1" }, perms: ["read", "send"], triggers: ["mention"], prefix: "", created: 1, expires: 9e15, target: { gateway: "gw1", agentId: id }, ...extra });

const asked: string[][] = [];
function req(perms: CtxGrant["perms"]) {
  const grants: CtxGrant[] = [
    base("ctx_a", { name: "网关开发-白泽", scope: { kind: "room", channel: "1", topic: 7 }, delivered: 100, joined: 200, used: 300 }),
    base("ctx_b", { name: "写手-乙", delivered: 150 }),
    base("ctx_old", { expires: 1 }),
    base("ctx_local", { kind: "local", target: undefined }),
  ];
  const rows: Record<string, unknown> = { ctx_a: { gid: "ctx_a", seq: 4520, room: "1", gateway: "gw1", mid: "m", state: "failed", reason: "投递失败", at: 400, done: 450 } };
  const core = { ctx: { store: { grants: (uid: string) => (uid === ISSUER ? grants : []), bridgeLatestMany: (gids: string[]) => { asked.push(gids); return new Map(gids.flatMap((g) => (rows[g] ? [[g, rows[g]]] : []))); } } } };
  const grant = { ...base("ctx_me", { kind: "local" }), perms };
  return { core, grant, url: new URL("https://aioa.example.com/api/v1/ctx/bridges"), params: [], req: new Request("https://aioa.example.com/api/v1/ctx/bridges") } as never;
}

test("接口: 没 dispatch 403 且说明缺 dispatch 与怎么拿; 只列没过期的桥接令牌, 按最后活动排, 字段齐", async () => {
  await assert.rejects(bridges(req(["read"])), (e: unknown) => e instanceof ApiFail && e.status === 403 && /缺少 dispatch 权限.*加上 dispatch/.test(e.message));
  const r = (await (await bridges(req(["read", "dispatch"]))).json()) as CtxBridges;
  assert.deepEqual(r.bridges.map((b) => b.id), ["ctx_a", "ctx_b"]);
  const [a, b] = r.bridges;
  assert.deepEqual({ ...a, expires: 0 }, { id: "ctx_a", name: "网关开发-白泽", gateway: "gw1", agentId: "ctx_a", room: "1", topic: 7, state: "error", reason: "投递失败", task: { seq: 4520, at: 400 }, lastActive: 450, expires: 0 });
  assert.equal(b!.state, "pending");
  assert.equal(b!.task, undefined);
  assert.deepEqual(asked.at(-1), ["ctx_a", "ctx_b"], "#1199: 只为在看的令牌一次批量取, 过期的与本地的不查");
});

test("#1199 批量取最近回合: 与逐个查同结果, 130 把也只一条语句且不用 UNION, 一把都没有不查, 语句失败退回逐个查", () => {
  const sql = memSql();
  const store = new CtxStore(sql);
  const gids = Array.from({ length: 130 }, (_, i) => `ctx_${i}`);
  for (const [i, gid] of gids.entries()) for (let k = 0; k < (i % 3); k++) store.bridge({ gid, seq: 100 + i * 10 + k, room: "1", gateway: "gw", mid: `m${i}-${k}`, state: "replied", reason: "", at: 1000 + k, done: 2000 + k });
  const one = (gid: string) => sql.exec("SELECT * FROM ctx_bridge WHERE gid = ? ORDER BY seq DESC LIMIT 1", gid).toArray()[0] ?? null;
  let n = 0;
  const counted = { exec: (q: string, ...b: unknown[]) => { if (/FROM ctx_bridge/.test(q)) n++; assert.ok(!q.includes("UNION"), "DO 限制复合 SELECT 支数"); return sql.exec(q, ...b); } } as unknown as SqlStorage;
  const many = Object.assign(Object.create(CtxStore.prototype), { sql: counted }) as CtxStore;
  const got = many.bridgeLatestMany(gids);
  assert.equal(n, 1, "130 把一条语句");
  for (const g of gids) assert.deepEqual(got.has(g) ? { ...got.get(g) } : null, one(g) ? { ...one(g) } : null, g);
  n = 0;
  assert.equal(many.bridgeLatestMany([]).size, 0);
  assert.equal(n, 0);
  const flaky = { exec: (q: string, ...b: unknown[]) => { if (q.includes("json_each")) throw new Error("no such table: json_each"); return sql.exec(q, ...b); } } as unknown as SqlStorage;
  const back = Object.assign(Object.create(CtxStore.prototype), { sql: flaky }) as CtxStore;
  const got2 = back.bridgeLatestMany(gids.slice(0, 5));
  for (const g of gids.slice(0, 5)) assert.deepEqual(got2.has(g) ? { ...got2.get(g) } : null, one(g) ? { ...one(g) } : null, `退回 ${g}`);
});
