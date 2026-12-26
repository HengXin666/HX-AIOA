import assert from "node:assert/strict";
import { test } from "node:test";
import { CTX_STREAM_SCAN, ctxMention, ctxStreamMatches, parseCtxStreamFilter, type CtxScope, type CtxStreamBatch, type CtxStreamEvent, type Envelope, type Project } from "@hx-aioa/protocol";
import { CtxService } from "../src/ctx/service";
import { handleCtx, isCtxWs } from "../src/ctx/route";
import { CTX_STREAM_TAG, subFor } from "../src/ctx/stream";
import { BASE, OWNER_UID, chatCore } from "./chat-core";

// #1033 片1 全局消息流: 一把令牌一条连接收可读范围内所有群; 续传不重不漏, gap, 服务端过滤, 越权拒绝, 吊销即断
const WS = "w:team";
const G1 = "1001";
const G2 = "1002";
const G3 = "1003";
const proj = (id: string, access: Project["access"]): Project => ({
  id,
  workspace: WS,
  name: id,
  access,
  status: "active",
  createdBy: OWNER_UID,
  created: 1,
  ord: 0,
});
const ROUTE_ROOM = {
  action: "push",
  channels: ["ws"],
  reason: "测试",
} as const;

type Sent = {
  frames: Record<string, any>[];
  closed?: { code: number; reason: string };
};

// 工作区 team: u_in 成员, 看得到 j:a (G1, G2), 看不到邀请制 j:b (G3)
function setup() {
  const t = chatCore(["u_in", "u_b", "u_out"]);
  const socks = new Map<string, WebSocket[]>();
  const host = {
    acceptWebSocket(ws: WebSocket, tags: string[]) {
      for (const tag of tags) socks.set(tag, [...(socks.get(tag) ?? []), ws]);
    },
    getWebSockets: (tag?: string) => socks.get(tag ?? "") ?? [],
  };
  const ctx = new CtxService(t.sql, host as never, () => t.core);
  Object.assign(t.core, {
    ctx,
    config: { settings: async () => ({}) },
    presence: { sent() {}, polled() {}, typed() {} },
  });
  t.core.pipeline.onSaved = (ev) => ctx.onSaved(ev);
  t.projects.ensureWorkspace({
    id: WS,
    name: "团队",
    createProject: "anyone",
    builtin: false,
    ord: 1,
  });
  t.projects.joinWorkspace(WS, "u_in", "member");
  t.projects.joinWorkspace(WS, "u_b", "member");
  t.projects.ensureProject(proj("j:a", "workspace"));
  t.projects.ensureProject(proj("j:b", "invite"));
  t.projects.place(G1, "j:a", 0);
  t.projects.place(G2, "j:a", 1);
  t.projects.place(G3, "j:b", 0);
  t.chats.patchChat(G1, { title: "后端开发" });
  const say = (ch: string, uid: string, text: string, extra: Partial<Envelope> = {}) =>
    t.core.pipeline.fromInput(
      {
        kind: "event",
        channel: ch,
        data: { title: text, severity: "normal" },
        ...extra,
      } as never,
      { source: { id: `user:${uid}`, name: uid, type: "user" }, by: uid },
      ROUTE_ROOM,
    );
  const grant = async (uid: string, scope: CtxScope, perms: ("read" | "listen" | "send")[] = ["read", "send"]) => {
    const r = await ctx.store.issue(uid, {
      kind: "local",
      name: "监听脚本",
      scope,
      perms,
      ttlMs: 90 * 86_400_000,
    });
    const get = async (q: string) => {
      const url = new URL(`${BASE}/api/v1/ctx/stream${q}`);
      const res = await handleCtx(t.core, new Request(url, { headers: { Authorization: `Bearer ${r.token}` } }), url);
      const text = await res.text();
      return {
        status: res.status,
        text,
        body: (text.startsWith("{") ? JSON.parse(text) : null) as CtxStreamBatch,
      };
    };
    return { ...r, get };
  };
  // 假 WS: 记下发出的帧与关闭
  const fakeWs = (att: Record<string, unknown>): WebSocket & Sent => {
    const s: Sent = { frames: [] };
    return Object.assign(s, {
      send: (x: string) => void s.frames.push(JSON.parse(x)),
      close: (code: number, reason: string) => void (s.closed = { code, reason }),
      deserializeAttachment: () => att,
    }) as never;
  };
  return { ...t, ctx, host, say, grant, fakeWs };
}

const flush = () => new Promise((r) => setTimeout(r, 20));
const seqs = (evs: CtxStreamEvent[]) => evs.map((e) => e.seq);

/** 从 cursor 一批批取到 more 为假, 收集全部事件。 */
async function drain(get: (q: string) => Promise<{ body: CtxStreamBatch }>, cursor: number, extra = "") {
  const all: CtxStreamEvent[] = [];
  let cur = cursor;
  for (let i = 0; i < 100; i++) {
    const b = (await get(`?cursor=${cur}&wait=0&limit=3${extra}`)).body;
    all.push(...b.events);
    assert.ok(b.cursor >= cur, "游标只进不退");
    cur = b.cursor;
    if (!b.more) break;
  }
  return { all, cursor: cur };
}

test("一条连接收可读范围内所有群, 分批续传不重不漏, 看不到的群不出现", async () => {
  const t = setup();
  const g = await t.grant("u_in", { kind: "workspace", id: WS });
  const start = await t.core.store.head();
  const want: number[] = [];
  for (let i = 0; i < 4; i++) {
    want.push((await t.say(G1, "u_b", `一 ${i}`)).seq);
    await t.say(G3, OWNER_UID, `机密 ${i}`);
    want.push((await t.say(G2, "u_b", `二 ${i}`)).seq);
  }
  const a = await drain(g.get, start);
  assert.deepEqual(seqs(a.all), want, "按 seq 升序, 每条一次");
  assert.ok(a.all.every((e) => e.room !== G3));
  assert.equal(a.cursor, await t.core.store.head());
  const e = a.all[0]!;
  assert.deepEqual(Object.keys(e).sort(), ["cursor", "fromName", "from", "kind", "mentionsMe", "room", "roomTitle", "seq", "text", "ts"].sort());
  assert.equal(e.roomTitle, "后端开发");
  assert.equal(e.cursor, e.seq);
  assert.equal(e.mentionsMe, false);
  // 断线后从上次游标续: 只有新的
  const more = [(await t.say(G2, "u_b", "新 1")).seq, (await t.say(G1, "u_b", "新 2")).seq];
  await t.say(G3, OWNER_UID, "机密新");
  const b = await drain(g.get, a.cursor);
  assert.deepEqual(seqs(b.all), more);
  // 全部 = 两次之和, 没有重复
  assert.equal(new Set([...seqs(a.all), ...seqs(b.all)]).size, want.length + more.length);
});

test("不给 cursor 从现在开始; cursor 超过 head 拒绝", async () => {
  const t = setup();
  const g = await t.grant("u_in", { kind: "workspace", id: WS });
  await t.say(G1, "u_b", "旧的");
  const r = await g.get("?wait=0");
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.events, []);
  assert.equal(r.body.cursor, await t.core.store.head());
  assert.equal((await g.get(`?cursor=${await t.core.store.head() + 5}&wait=0`)).status, 400);
  assert.equal((await g.get("?cursor=abc&wait=0")).status, 400);
});

test("积压超过 CTX_STREAM_SCAN: 只补最近的并标 gap, gap 段之后不重不漏", async () => {
  const t = setup();
  const g = await t.grant("u_in", { kind: "workspace", id: WS });
  const start = await t.core.store.head();
  const total = CTX_STREAM_SCAN + 7;
  for (let i = 0; i < total; i++) await t.say(G1, "u_b", `第 ${i}`);
  const head = await t.core.store.head();
  const first = (await g.get(`?cursor=${start}&wait=0`)).body;
  assert.deepEqual(first.gap, { from: start, to: head - CTX_STREAM_SCAN });
  assert.equal(first.events[0]!.seq, head - CTX_STREAM_SCAN + 1);
  const got = [...first.events];
  let cur = first.cursor;
  while (cur < head) {
    const b = (await g.get(`?cursor=${cur}&wait=0`)).body;
    assert.equal(b.gap, undefined, "续上之后不再标 gap");
    got.push(...b.events);
    cur = b.cursor;
  }
  assert.equal(got.length, CTX_STREAM_SCAN);
  assert.deepEqual(
    seqs(got),
    Array.from({ length: CTX_STREAM_SCAN }, (_, i) => head - CTX_STREAM_SCAN + 1 + i),
  );
});

test("服务端过滤: 群, 作者, 类型, @我, 议题; 条件之间都要满足", async () => {
  const t = setup();
  const g = await t.grant("u_in", { kind: "workspace", id: WS });
  const me = ctxMention(g.grant.id);
  const start = await t.core.store.head();
  const a = await t.say(G1, "u_b", "群一 u_b");
  const b = await t.say(G2, "u_b", "群二 u_b");
  const c = await t.say(G2, "u_in", "群二 u_in");
  const m = await t.say(G2, "u_b", "@我", { mentions: [me] });
  const tp = await t.say(G1, "u_b", "议题里", { topic: 77 });
  const q = (x: string) => g.get(`?cursor=${start}&wait=0${x}`).then((r) => seqs(r.body.events));
  assert.deepEqual(await q(""), [a.seq, b.seq, c.seq, m.seq, tp.seq]);
  assert.deepEqual(await q(`&room=${G1}`), [a.seq, tp.seq]);
  assert.deepEqual(await q(`&room=${G2}&from=u_in`), [c.seq]);
  assert.deepEqual(await q("&mention=1"), [m.seq]);
  assert.deepEqual(await q("&topic=77"), [tp.seq]);
  assert.deepEqual(await q("&kind=image"), []);
  assert.deepEqual(await q("&kind=text"), [a.seq, b.seq, c.seq, m.seq, tp.seq]);
  const all = (await g.get(`?cursor=${start}&wait=0`)).body;
  assert.equal(all.events.find((e) => e.seq === m.seq)!.mentionsMe, true);
  assert.equal(all.events.find((e) => e.seq === tp.seq)!.topicId, 77);
  // 被过滤掉的也算扫过: 游标照样走到 head
  assert.equal((await g.get(`?cursor=${start}&wait=0&mention=1`)).body.cursor, await t.core.store.head());
  assert.equal((await g.get("?wait=0&kind=voice")).status, 400);
  assert.equal((await g.get("?wait=0&topic=x")).status, 400);
});

test("越权拒绝: 范围外的群 403, 没有 read 权限 403, 单群令牌订别的群 403, 无效令牌 401", async () => {
  const t = setup();
  const w = await t.grant("u_in", { kind: "workspace", id: WS });
  assert.equal((await w.get(`?room=${G3}&wait=0`)).status, 403);
  assert.equal((await w.get(`?room=${G1},${G3}&wait=0`)).status, 403);
  const noRead = await t.grant("u_in", { kind: "workspace", id: WS }, ["listen"]);
  assert.equal((await noRead.get("?wait=0")).status, 403);
  const one = await t.grant("u_in", { kind: "room", channel: G1 });
  assert.equal((await one.get(`?room=${G2}&wait=0`)).status, 403);
  // 单群令牌只收它那个群
  const start = await t.core.store.head();
  const x = await t.say(G1, "u_b", "一");
  await t.say(G2, "u_b", "二");
  assert.deepEqual(seqs((await one.get(`?cursor=${start}&wait=0`)).body.events), [x.seq]);
  const url = new URL(`${BASE}/api/v1/ctx/stream?wait=0`);
  assert.equal((await handleCtx(t.core, new Request(url, { headers: { Authorization: "Bearer hxc_bad" } }), url)).status, 401);
});

test("长轮询: 新消息叫醒; 别的群的不算, 等到自己能看的; 吊销时 401", async () => {
  const t = setup();
  const g = await t.grant("u_in", { kind: "workspace", id: WS });
  const start = await t.core.store.head();
  const p = g.get(`?cursor=${start}&wait=5`);
  await flush();
  await t.say(G3, OWNER_UID, "看不到");
  await flush();
  const x = await t.say(G2, "u_b", "来了");
  const r = await p;
  assert.deepEqual(seqs(r.body.events), [x.seq]);
  const p2 = g.get(`?cursor=${r.body.cursor}&wait=5`);
  await flush();
  t.ctx.store.revoke("u_in", g.grant.id);
  t.ctx.revoked(g.grant.id);
  assert.equal((await p2).status, 401);
});

test("WS: 先补发再实时, 按 seq 升序不重复, 吊销即断", async () => {
  const t = setup();
  const g = await t.grant("u_in", { kind: "workspace", id: WS });
  const start = await t.core.store.head();
  const old = [(await t.say(G1, "u_b", "旧 1")).seq, (await t.say(G2, "u_b", "旧 2")).seq];
  const sub = await subFor(t.core, g.grant, {}, "ws");
  assert.ok(typeof sub !== "string");
  const ws = t.fakeWs({ ctx: g.grant.id, stream: {} });
  t.host.acceptWebSocket(ws, [CTX_STREAM_TAG, `${CTX_STREAM_TAG}:${g.grant.id}`]);
  await t.ctx.stream.attach(ws, sub, start);
  // 补发还没跑完就来了新消息: 也只推一次, 排在补发之后
  const live = [(await t.say(G2, "u_b", "实时 1")).seq];
  await t.say(G3, OWNER_UID, "看不到");
  live.push((await t.say(G1, "u_b", "实时 2")).seq);
  await flush();
  assert.equal(ws.frames[0]!.t, "ctx_stream_hello");
  assert.ok(ws.frames[0]!.heartbeatS > 0);
  const got = ws.frames.filter((f) => f.t === "ctx_stream").flatMap((f) => seqs(f.events));
  assert.deepEqual(got, [...old, ...live]);
  t.ctx.store.revoke("u_in", g.grant.id);
  t.ctx.revoked(g.grant.id);
  assert.equal(ws.closed?.code, 4401);
});

test("WS 订阅: 休眠醒来按令牌此刻的范围重算, 范围外的订阅断开; 路由认 /ctx/stream 的握手", async () => {
  const t = setup();
  const g = await t.grant("u_in", { kind: "workspace", id: WS });
  // 没走 attach (模拟休眠后内存丢了): 按附件里的订阅重算, 越过范围就断
  const bad = t.fakeWs({ ctx: g.grant.id, stream: { rooms: [G3] } });
  t.host.acceptWebSocket(bad, [CTX_STREAM_TAG]);
  const ok = t.fakeWs({ ctx: g.grant.id, stream: { rooms: [G1] } });
  t.host.acceptWebSocket(ok, [CTX_STREAM_TAG]);
  const x = await t.say(G1, "u_b", "一");
  await t.say(G2, "u_b", "二");
  await flush();
  assert.equal(bad.closed?.code, 4401);
  assert.deepEqual(
    ok.frames.flatMap((f) => seqs(f.events)),
    [x.seq],
  );
  assert.ok(isCtxWs(new URL(`${BASE}/api/v1/ctx/stream`)));
});

test("协议: 查询参数解析与默认判定", () => {
  const f = parseCtxStreamFilter(new URLSearchParams("room=a,b&from=u1&kind=text&mention=1&topic=3"));
  assert.deepEqual(f, {
    rooms: ["a", "b"],
    topics: [3],
    from: ["u1"],
    kinds: ["text"],
    mentionOnly: true,
  });
  assert.equal(typeof parseCtxStreamFilter(new URLSearchParams(`room=${Array.from({ length: 51 }, (_, i) => i).join(",")}`)), "string");
  const e: CtxStreamEvent = {
    cursor: 1,
    room: "a",
    roomTitle: "A",
    seq: 1,
    from: "u1",
    fromName: "小明",
    text: "hi",
    mentionsMe: false,
    kind: "text",
    ts: 1,
  };
  assert.equal(ctxStreamMatches(e, { from: ["小明"] }), true);
  assert.equal(ctxStreamMatches(e, { rooms: ["a"], mentionOnly: true }), false);
  assert.equal(ctxStreamMatches(e, { topics: [1] }), false);
});
