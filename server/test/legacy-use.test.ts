import assert from "node:assert/strict";
import { test } from "node:test";
import { HEADER_SKILL, LEGACY_USE_DAYS, PATH_AGENT_DONE, PATH_AGENT_NEXT, PATH_CTX_LEGACY_USE, PATH_LEGACY_USE, type LegacyUseList } from "@hx-aioa/protocol";
import { ctxLegacyUse, legacySummary } from "../src/legacy-use";
import type { CtxReq } from "../src/ctx/route";
import { AGENT_NEXT_ROUTES } from "../src/api-agent-next";
import { PRESENCE_ROUTES, chatConnected } from "../src/api-presence";
import { ChatStore } from "../src/chat-store";
import { allowed, type Core, type Principal } from "../src/core";
import { EventStore } from "../src/store";
import type { Attachment } from "../src/sockets";
import { DEFAULT_BOOK } from "../src/prompts/book";
import { memSql } from "./sql";

const CH = "g-patrol";
const KEY = "k-legacy";
const BASE = "https://hub.test";
const UA = "hx-aioa-agent/1 hxaioa-cli/0.9.35";
const SKILL = "setup=3,hx-aioa@13.21";
const MIN = 60_000;
const DAY = 86_400_000;

function setup() {
  const raw = memSql();
  let writes = 0;
  const sql = {
    exec: (q: string, ...b: unknown[]) => {
      const r = raw.exec(q, ...b);
      writes += r.rowsWritten;
      return r;
    },
  } as unknown as SqlStorage;
  const chats = new ChatStore(sql);
  const core = {
    store: new EventStore(sql, (fn) => fn()),
    chats,
    prompts: DEFAULT_BOOK,
    kernel: { get: () => undefined },
    projects: { placeOf: () => null, projectOf: () => undefined },
    market: { sources: () => [] },
    sockets: { toAllClients() {}, toV1Clients() {}, toEach() {}, chatSockets: () => [] },
    presence: { polled() {}, sent() {} },
    registry: { key: () => null, source: () => null },
  } as unknown as Core;
  chats.replaceChat({ channel: CH, title: "巡群", updated: 1, agents: [{ keyId: KEY, sourceId: "s1", name: "巡群员", reads: [CH], created: 1, handled: 0 }] });
  const key = { owner: false, key: { id: KEY, name: "巡群员", scopes: ["messages:send", "events:read"], channels: [CH] } } as unknown as Principal;
  const owner = { owner: true } as unknown as Principal;
  return { core, sql, chats, key, owner, writes: () => writes };
}

async function call(core: Core, who: Principal, method: string, path: string, body?: unknown) {
  const url = new URL(BASE + path);
  const r = [...AGENT_NEXT_ROUTES, ...PRESENCE_ROUTES].find((x) => x.method === method && x.re.test(url.pathname))!;
  if (!allowed(who, r.need)) return { status: 403, body: {} as Record<string, unknown> };
  const req = new Request(url, { method, headers: { "User-Agent": UA, [HEADER_SKILL]: SKILL }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const res = await r.handler({ req, url, params: [], who, core });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

const usesOf = async (core: Core, who: Principal) => (await call(core, who, "GET", PATH_LEGACY_USE)).body as unknown as LegacyUseList;

test("群密钥调 next / done: 主人能按 key 读到次数, 时间, 版本与所在群; 群密钥读不到", async () => {
  const t = setup();
  await call(t.core, t.key, "GET", PATH_AGENT_NEXT);
  await call(t.core, t.key, "GET", PATH_AGENT_NEXT);
  await call(t.core, t.key, "POST", PATH_AGENT_DONE, { seqs: [] });
  const list = await usesOf(t.core, t.owner);
  assert.equal(list.days, LEGACY_USE_DAYS);
  assert.equal(list.uses.length, 1);
  const u = list.uses[0]!;
  assert.equal(u.keyId, KEY);
  assert.equal(u.channel, CH);
  assert.equal(u.title, "巡群");
  assert.equal(u.name, "巡群员");
  assert.equal(u.ua, UA);
  assert.equal(u.skill, SKILL);
  assert.equal(u.hits.next?.n, 2);
  assert.equal(u.hits.done?.n, 1);
  assert.ok(u.first <= u.last);
  assert.deepEqual(Object.values(u.days), [{ next: 2, done: 1 }]);
  assert.equal(u.gone, undefined);
  assert.equal((await call(t.core, t.key, "GET", PATH_LEGACY_USE)).status, 403);
});

test("主人自己调或没有调用时不记", async () => {
  const t = setup();
  assert.deepEqual((await usesOf(t.core, t.owner)).uses, []);
  await assert.rejects(call(t.core, t.owner, "GET", PATH_AGENT_NEXT), /不是群里接入的 Agent/);
  assert.deepEqual((await usesOf(t.core, t.owner)).uses, []);
});

test("写库克制: 首次见写一行, 30 分钟内再多次调用不写, cron 合并成一行; 没新调用 cron 不写", () => {
  const t = setup();
  const now = Date.UTC(2026, 11, 24, 8);
  const seen = { channel: CH };
  const w0 = t.writes();
  t.chats.legacy.hit(KEY, "next", seen, now);
  assert.equal(t.writes() - w0, 1);
  for (let i = 1; i <= 20; i++) t.chats.legacy.hit(KEY, "next", seen, now + i * MIN);
  assert.equal(t.writes() - w0, 1);
  // 换一次唤醒读库: 只有首次那一次
  assert.equal(new ChatStore(t.sql).legacy.list(now + 21 * MIN)[0]!.hits.next?.n, 1);
  assert.equal(t.chats.legacy.flush(now + 30 * MIN), 1);
  assert.equal(new ChatStore(t.sql).legacy.list(now + 30 * MIN)[0]!.hits.next?.n, 21);
  const w1 = t.writes();
  assert.equal(t.chats.legacy.flush(now + 60 * MIN), 0);
  assert.equal(t.writes(), w1);
  // 落后 30 分钟后的一次调用当场写
  t.chats.legacy.hit(KEY, "next", seen, now + 61 * MIN);
  assert.equal(t.writes() - w1, 1);
});

test("跨唤醒累加, 按天只留最近 14 天, 14 天没见的 key 被清掉", () => {
  const t = setup();
  const d0 = Date.UTC(2026, 11, 1, 12);
  t.chats.legacy.hit(KEY, "trigger", {}, d0);
  t.chats.legacy.hit("k-old", "next", {}, d0);
  const later = new ChatStore(t.sql);
  const d1 = d0 + 14 * DAY;
  later.legacy.hit(KEY, "next", {}, d1);
  const u = later.legacy.list(d1).find((x) => x.keyId === KEY)!;
  assert.equal(u.hits.trigger?.n, 1);
  assert.equal(u.hits.next?.n, 1);
  assert.equal(u.first, d0);
  assert.deepEqual(Object.keys(u.days), ["2026-12-15"]);
  assert.ok(later.legacy.flush(d0 + 15 * DAY) >= 1);
  assert.deepEqual(
    new ChatStore(t.sql).legacy.list(d0 + 15 * DAY).map((x) => x.keyId),
    [KEY],
  );
});

test("role=chat 群密钥长连接上记 ws, 带 pv, device 与 User-Agent; 主人令牌连不记", () => {
  const t = setup();
  const ws = { serializeAttachment() {} } as unknown as WebSocket;
  const att = { device: "cli-box", proto: "v1", role: "chat" } as unknown as Attachment;
  const req = new Request(`${BASE}/api/v1/stream?role=chat&device=cli-box&pv=7&token=x`, { headers: { "User-Agent": UA } });
  chatConnected(t.core, ws, att, t.key, req);
  chatConnected(t.core, ws, { ...att }, t.owner, req);
  const uses = t.chats.legacy.list();
  assert.equal(uses.length, 1);
  assert.equal(uses[0]!.hits.ws?.n, 1);
  assert.equal(uses[0]!.pv, 7);
  assert.equal(uses[0]!.device, "cli-box");
  assert.equal(uses[0]!.ua, UA);
  assert.equal(uses[0]!.channel, CH);
});

test("key 不在任何群里了 (删了或轮换) 标 gone", async () => {
  const t = setup();
  t.chats.legacy.hit("k-rotated", "next", { channel: CH }, Date.now());
  const u = (await usesOf(t.core, t.owner)).uses.find((x) => x.keyId === "k-rotated")!;
  assert.equal(u.gone, true);
});

test("外接令牌 (要 read) 读汇总: 每入口次数, key 数, 连续为 0 天数; 不带 key 与群; 没有 read 403", async () => {
  const t = setup();
  const d0 = Date.UTC(2026, 11, 24, 8);
  t.chats.legacy.hit(KEY, "ws", { channel: CH, skill: SKILL, ua: UA }, d0);
  t.chats.legacy.hit(KEY, "next", { channel: CH, skill: SKILL, ua: UA }, d0 + MIN);
  t.chats.legacy.hit("k-2", "next", { skill: SKILL, ua: UA }, d0 + 2 * DAY);
  const s = legacySummary(t.chats.legacy, d0 + 3 * DAY);
  assert.equal(s.days, LEGACY_USE_DAYS);
  assert.equal(s.since, d0);
  assert.deepEqual(s.entries.ws, { n: 1, keys: 1, last: d0, zero: 2, ready: false });
  assert.deepEqual(s.entries.next, { n: 2, keys: 2, last: d0 + 2 * DAY, zero: 0, ready: false });
  // 从没调过的入口从计量起点算
  assert.deepEqual(s.entries.trigger, { n: 0, keys: 0, zero: 2, ready: false });
  assert.deepEqual(s.daily, [{ day: "2026-12-26", hits: { next: 1 } }, { day: "2026-12-24", hits: { ws: 1, next: 1 } }]);
  assert.deepEqual(s.clients, [{ skill: SKILL, ua: UA, keys: 2, entries: ["next", "ws"] }]);
  assert.ok(!JSON.stringify(s).includes(KEY) && !JSON.stringify(s).includes(CH));
  // 最近一次 ws 过了 14 个整天: 可以下线
  assert.equal(legacySummary(t.chats.legacy, d0 + 15 * DAY).entries.ws.ready, true);

  const req = (perms: string[]) => ({ core: t.core, req: new Request(BASE + PATH_CTX_LEGACY_USE), url: new URL(BASE + PATH_CTX_LEGACY_USE), params: [], grant: { perms } }) as unknown as CtxReq;
  assert.equal(ctxLegacyUse(req(["read"])).status, 200);
  assert.throws(() => ctxLegacyUse(req(["send"])), /缺少 read/);
});

test("计量起点: 没有调用时第一次读汇总记下, 之后不变; 调用路径不写起点", () => {
  const t = setup();
  const d0 = Date.UTC(2026, 11, 24, 8);
  assert.equal(legacySummary(t.chats.legacy, d0).since, d0);
  assert.equal(legacySummary(new ChatStore(t.sql).legacy, d0 + DAY).since, d0);
  assert.deepEqual(legacySummary(t.chats.legacy, d0 + 16 * DAY).entries.ws, { n: 0, keys: 0, zero: 15, ready: true });
});
