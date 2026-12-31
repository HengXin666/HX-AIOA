import assert from "node:assert/strict";
import { test } from "node:test";
import { AGENT_LOCAL_PROTECTED_PATHS, FRAME_CTL, ctxSourceId, dispatchFailOfLocal, localClock, localLine, localPickBlock, parseCtl, parseStatus, type CtxWork } from "@hx-aioa/protocol";
import { PROTO_V1 } from "../src/constants";
import { listenTag } from "../src/ctx/listen";
import { replayInbox } from "../src/ctx/local-ctl";
import { localSwapShadow } from "../src/ctx/local-swap";
import { CtxStore } from "../src/ctx/store";
import { handleCtx } from "../src/ctx/route";
import { BASE, OWNER_UID } from "./chat-core";
import { G, STRANGER, setup } from "./topic-core";

// #2419 LoLi-PR L4: 本地 Agent 上报状态进人员池, 阻塞不派, 取消 / 续跑离线补投与回执, 影子换人只记不换

type Ws = { frames: Record<string, unknown>[]; tags: string[]; att: Record<string, unknown>; send(s: string): void; deserializeAttachment(): unknown };

function world() {
  const t = setup();
  const socks: Ws[] = [];
  (t.ctx as unknown as { host: unknown }).host = { getWebSockets: (tag: string) => socks.filter((w) => w.tags.includes(tag)), acceptWebSocket() {} };
  const typed: { room: string; id: string; work?: CtxWork }[] = [];
  Object.assign(t.core.presence, { typed: (room: string, id: string, _n: string, _now: number, _ttl: number, work?: CtxWork) => typed.push({ room, id, ...(work ? { work } : {}) }), sent: () => undefined });
  const connect = (gid: string, att: Record<string, unknown> = {}): Ws => {
    const a = { device: "ctx", proto: PROTO_V1, role: "chat", ctx: gid, ...att };
    const ws: Ws = { frames: [], tags: [listenTag(gid)], att: a, send(s: string) { ws.frames.push(JSON.parse(s)); }, deserializeAttachment: () => a };
    socks.push(ws);
    return ws;
  };
  const token = async (uid: string, name: string, perms: string[]) => {
    const r = await t.ctx.store.issue(uid, { kind: "local", name, scope: { kind: "room", channel: G }, perms: perms as never, ttlMs: 86_400_000 });
    t.ctx.store.join(t.ctx.store.grant(r.grant.id)!);
    const req = async (method: string, path: string, body?: unknown) => {
      const url = new URL(`${BASE}/api/v1/ctx${path}?format=json`);
      const res = await handleCtx(t.core, new Request(url, { method, headers: { Authorization: `Bearer ${r.token}` }, ...(body ? { body: JSON.stringify(body) } : {}) }), url);
      return { status: res.status, body: (await res.json()) as Record<string, any> };
    };
    return { id: r.grant.id, req };
  };
  return { ...t, socks, typed, connect, token };
}

const CAPS = { models: ["claude-opus"], runTests: true, writeRepo: true, product: "claude" };

test("上报 working / caps / quota: 人员池本地行带四项字段与状态句, 能力补上默认护栏 (不许部署, 保护 tests/ .github/)", async () => {
  const w = world();
  const local = await w.token(OWNER_UID, "反重力", ["read", "listen", "send"]);
  const boss = await w.token(OWNER_UID, "总调度", ["read", "dispatch"]);
  w.connect(local.id);
  const r = await local.req("POST", "/status", { room: G, working: { phase: "写测试", task: "#123", progress: { done: 3, total: 5 } }, caps: { ...CAPS, protectedPaths: [] }, quota: { left: 42, resetAt: 1 } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.state.caps.protectedPaths, [...AGENT_LOCAL_PROTECTED_PATHS], "上报里清空保护路径也以默认值为准");
  assert.equal(r.body.state.caps.deploy, false);
  const pool = await boss.req("GET", "/status");
  assert.equal(pool.status, 200, JSON.stringify(pool.body));
  const row = pool.body.locals.find((x: { id: string }) => x.id === local.id);
  assert.ok(row, "颁发人人员池里有本地行");
  assert.equal(row.line, "工作中 · 写测试 · #123 · 3/5");
  assert.equal(row.online, true);
  assert.equal(row.can, true);
  assert.deepEqual(row.quota, { left: 42, resetAt: 1 });
  assert.equal(row.caps.runTests, true);
  assert.deepEqual(row.guard, { deploy: false, protectedPaths: [...AGENT_LOCAL_PROTECTED_PATHS] });
  const seen = w.typed.find((x) => x.id === ctxSourceId(local.id));
  assert.equal(seen?.room, G);
  assert.equal(seen?.work?.live, "工作中 · 写测试 · #123 · 3/5", "两端成员栏在线状态里同一句");
});

test("blocked{quota, until}: 人员池写 阻塞 · 没额度 · <时刻> 恢复, 不可派; 阻塞落令牌行, 冷实例仍挡住; unblock 后可派", async () => {
  const w = world();
  const local = await w.token(OWNER_UID, "克劳德", ["read", "listen"]);
  const boss = await w.token(OWNER_UID, "总调度", ["read", "dispatch"]);
  w.connect(local.id);
  const until = Date.now() + 3_600_000;
  assert.equal((await local.req("POST", "/status", { room: G, blocked: { reason: "quota", until } })).status, 200);
  const rowOf = async (id: string) => (await boss.req("GET", "/status")).body.locals.find((x: { id: string }) => x.id === id);
  const row = await rowOf(local.id);
  assert.equal(row.line, `阻塞 · 没额度 · ${localClock(until)} 恢复`);
  assert.equal(row.can, false);
  assert.equal(row.why, "阻塞 · 没额度");
  assert.equal(w.typed.at(-1)?.work?.turn, "blocked");
  assert.equal(new CtxStore(w.sql).grant(local.id)?.local?.blocked?.reason, "quota", "阻塞写进令牌行");
  await local.req("POST", "/status", { blocked: null });
  assert.equal((await rowOf(local.id)).can, true);
});

test("离线时发 cancel / resume 进信箱, 上线补投, 回执前每次连上都补, ack 后出信箱; 在线的直接推到", async () => {
  const w = world();
  const local = await w.token(OWNER_UID, "本地", ["read", "listen"]);
  const boss = await w.token(OWNER_UID, "总调度", ["read", "dispatch"]);
  const a = await boss.req("POST", "/ctl", { to: "本地", ctl: { op: "cancel", thread: "t1" } });
  const b = await boss.req("POST", "/ctl", { to: local.id, ctl: { op: "resume", session: "s9", checkpoint: "12" } });
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(a.body.delivered, false);
  assert.equal(b.body.inbox, 2);
  const g = w.ctx.store.grant(local.id)!;
  const ws = w.connect(local.id);
  assert.equal(replayInbox(w.core, ws as never, g), 2);
  assert.deepEqual(ws.frames.map((f) => [f.t, (f.ctl as { op: string }).op]), [[FRAME_CTL, "cancel"], [FRAME_CTL, "resume"]]);
  assert.deepEqual(ws.frames[1]!.ctl, { op: "resume", session: "s9", checkpoint: "12" });
  const again = w.connect(local.id);
  replayInbox(w.core, again as never, g);
  assert.equal(again.frames.length, 2, "没回执的重连再补一次");
  const ack = await local.req("POST", "/status", { ack: [a.body.id] });
  assert.equal(ack.body.inbox, 1);
  const c = await boss.req("POST", "/ctl", { to: local.id, ctl: { op: "cancel" } });
  assert.equal(c.body.delivered, true);
  assert.equal(ws.frames.at(-1)?.id, c.body.id, "在线的长连马上收到");
});

test("ctl 只能发给同一接入人的本地 Agent, 要 dispatch 权限", async () => {
  const w = world();
  const other = await w.token(STRANGER, "别人的", ["read", "listen"]);
  const boss = await w.token(OWNER_UID, "总调度", ["read", "dispatch"]);
  const plain = await w.token(OWNER_UID, "没调度权", ["read"]);
  assert.equal((await boss.req("POST", "/ctl", { to: other.id, ctl: { op: "cancel" } })).status, 404);
  assert.equal((await plain.req("POST", "/ctl", { to: boss.id, ctl: { op: "cancel" } })).status, 403);
  assert.equal((await boss.req("POST", "/ctl", { to: "x", ctl: { op: "resume" } })).status, 400);
});

test("影子换人: blocked{auth} 记本该换 (归 没登录), 有没回执的指令记等了多久; 只记不换, 人员池带 localShadow", async () => {
  const w = world();
  const a = await w.token(OWNER_UID, "没登录的", ["read", "listen"]);
  const b = await w.token(OWNER_UID, "没回执的", ["read", "listen"]);
  const boss = await w.token(OWNER_UID, "总调度", ["read", "dispatch"]);
  await a.req("POST", "/status", { blocked: { reason: "auth", detail: "claude 要重新 /login" } });
  await boss.req("POST", "/ctl", { to: b.id, ctl: { op: "cancel" } });
  assert.equal((await localSwapShadow(w.core, OWNER_UID)).length, 2);
  const shadow = (await boss.req("GET", "/status")).body.localShadow as { gid: string; why: string; kind?: string; swap: boolean }[];
  assert.deepEqual(shadow.map((s) => [s.gid, s.why, s.kind ?? null, s.swap]).sort(), [[a.id, "blocked_auth", "no_auth", false], [b.id, "no_ack", "timeout", false]].sort(), "没回执的那把从没连上: 失联影子判定归 timeout (#2492)");
  assert.ok(w.ctx.store.grant(a.id), "影子期不收回令牌");
});

test("旧 POST /ctx/working {on:true} 等价于 phase working, 人员池看得到; 校验不过的上报 400", async () => {
  const w = world();
  const local = await w.token(OWNER_UID, "老版本", ["read", "listen"]);
  const boss = await w.token(OWNER_UID, "总调度", ["read", "dispatch"]);
  assert.equal((await local.req("POST", "/working", { room: G })).status, 200);
  assert.equal((await boss.req("GET", "/status")).body.locals.find((x: { id: string }) => x.id === local.id).working.phase, "working");
  assert.equal((await local.req("POST", "/status", { blocked: { reason: "sleepy" } })).status, 400);
  assert.equal((await local.req("POST", "/status", {})).status, 400);
});

test("协议: 选人按能力过滤, 失败分类按阻塞原因, 状态句与校验", () => {
  const on = { online: true, caps: { ...CAPS, runTests: false } };
  assert.equal(localPickBlock(on, { runTests: true }), "不能跑测试", "要跑测试的活不派给 runTests:false 的");
  assert.equal(localPickBlock(on, { writeRepo: true }), "");
  assert.equal(localPickBlock({ ...on, blocked: { reason: "dep", until: 1 } }, {}, 2), "", "过了恢复时刻的阻塞不再挡");
  assert.equal(localPickBlock({ online: false }), "离线 (没有 ctx listen 长连)");
  assert.equal(dispatchFailOfLocal({ blocked: { reason: "quota" } }), "no_quota");
  assert.equal(dispatchFailOfLocal({ blocked: { reason: "auth" } }), "no_auth");
  assert.equal(dispatchFailOfLocal({ lost: true }), "timeout");
  assert.equal(dispatchFailOfLocal({ blocked: { reason: "need_human" } }), undefined);
  assert.equal(localLine({ blocked: { reason: "need_human", detail: "要你点头合 PR" } }, true), "阻塞 · 要人: 要你点头合 PR");
  assert.equal(localLine({}, true), "在听");
  assert.match(String(parseStatus({ working: { phase: "x", progress: { done: 6, total: 5 } } })), /done <= total/);
  assert.match(String(parseStatus({ caps: { ...CAPS, product: "hark" } })), /本地产品/);
  assert.deepEqual(parseCtl({ to: "a", ctl: { op: "resume", session: "s", checkpoint: "3" } }), { to: "a", ctl: { op: "resume", session: "s", checkpoint: "3" } });
});
