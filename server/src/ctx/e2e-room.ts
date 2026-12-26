// 自助线上测试口 (#1195): 外接令牌建一次性测试群与限时群密钥, 验群密钥链路不用主账号凭证
// 只认本表里记着的群 (且是这把令牌建的), 真实群一律当不存在; 到期由 DO 闹钟删群 (key, Agent, 消息一起), 不加轮询
import {
  E2E_KEYS_PER_ROOM,
  E2E_ROOM_PREFIX,
  E2E_ROOMS_MAX,
  E2E_ROOMS_PER_GRANT,
  E2E_TTL_DEFAULT_S,
  E2E_TTL_MAX_S,
  type CtxE2eCleared,
  type CtxE2eKeyCreated,
  type CtxE2eRoomView,
  type CtxGrant,
  MENTION_AGENT_PREFIX,
  SOURCE_TYPE_USER,
  USER_SOURCE_PREFIX,
} from "@hx-aioa/protocol";
import { messageInput } from "../api-events";
import { createAgent, dropAgent } from "../api-chats";
import { deleteGroup } from "../api-chat-delete";
import { randomId } from "../auth";
import { CODE_CONFLICT, CODE_FORBIDDEN, CODE_NOT_FOUND, CODE_RATE_LIMITED } from "../constants";
import type { Core } from "../core";
import { ApiFail, json, readJson } from "../http";
import type { Timers } from "../timers";
import { errCtxPermMissing, CTX_TEXT_MAX } from "./constants";
import { addE2eMembers, dropE2eUsers, e2eSession, type E2ePeople } from "./e2e-people";
import { bad } from "./read";
import type { CtxReq } from "./route";
import { ROUTE_SELF } from "./send";

export const TIMER_E2E_PREFIX = "e2e-room:";
const SEND = "send";
const TTL_MIN_S = 30;
const ID_BYTES = 6;
const KEY_BASE = "e2e-key";
const COUNT_CAP = 200;
const ERR_GONE = "没有这个测试群, 或不是这把令牌建的";
const ERR_KEY_GONE = "测试群里没有这把密钥";

type Row = { channel: string; grant: string; expires: number };

/** 测试群登记表: 一行一个活着的测试群; 只在建与删时写, 读走内存。 */
export class E2eRooms {
  private ready = false;
  // 测试成员与测试员的账号目录, 由 Hub 接上 (#1295)
  people?: E2ePeople;

  constructor(
    private readonly sql: SqlStorage,
    readonly timers?: Timers,
  ) {}

  /** 建表 (#1751): Hub 的 init 里先调一次, 之后的懒调由 SchemaVer 跳过。 */
  table(): void {
    if (this.ready) return;
    this.sql.exec("CREATE TABLE IF NOT EXISTS e2e_room (channel TEXT PRIMARY KEY, grant TEXT NOT NULL, expires INTEGER NOT NULL) WITHOUT ROWID");
    this.sql.exec("CREATE TABLE IF NOT EXISTS e2e_user (channel TEXT NOT NULL, uid TEXT NOT NULL, PRIMARY KEY (channel, uid)) WITHOUT ROWID");
    this.ready = true;
  }

  list(): Row[] {
    this.table();
    return this.sql.exec<Row>("SELECT channel, grant, expires FROM e2e_room").toArray();
  }

  get(channel: string): Row | null {
    this.table();
    return this.sql.exec<Row>("SELECT channel, grant, expires FROM e2e_room WHERE channel = ?", channel).toArray()[0] ?? null;
  }

  add(r: Row): void {
    this.table();
    this.sql.exec("INSERT INTO e2e_room (channel, grant, expires) VALUES (?, ?, ?)", r.channel, r.grant, r.expires);
  }

  users(channel: string): string[] {
    this.table();
    return this.sql.exec<{ uid: string }>("SELECT uid FROM e2e_user WHERE channel = ?", channel).toArray().map((r) => r.uid);
  }

  addUser(channel: string, uid: string): void {
    this.table();
    this.sql.exec("INSERT OR IGNORE INTO e2e_user (channel, uid) VALUES (?, ?)", channel, uid);
  }

  removeUser(channel: string, uid: string): void {
    this.table();
    this.sql.exec("DELETE FROM e2e_user WHERE channel = ? AND uid = ?", channel, uid);
  }

  remove(channel: string): void {
    this.table();
    this.sql.exec("DELETE FROM e2e_room WHERE channel = ?", channel);
  }
}

function rooms(core: Core): E2eRooms {
  if (!core.e2e) throw new ApiFail(404, CODE_NOT_FOUND, ERR_GONE);
  return core.e2e;
}

function needSend(g: CtxGrant): void {
  if (!g.perms.includes(SEND)) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing(SEND));
}

/** 删一个测试群: 群里的 Agent (key 作废, 正在订流的收 4401), 消息, 群资料 (只留墓碑), 旧入口计量行一起清; 返回删完后还剩多少。 */
export async function dropE2eRoom(core: Core, channel: string): Promise<CtxE2eCleared> {
  const e2e = rooms(core);
  const usersLeft = await dropE2eUsers(core, channel);
  const { deleted } = await deleteGroup(core, channel);
  // 测试密钥的旧入口计量不留进主人的下线证据: 按群前缀清 (含先删掉的 key 与以前漏清的)
  for (const u of core.chats.legacy.list()) if (u.channel?.startsWith(E2E_ROOM_PREFIX)) core.chats.legacy.drop(u.keyId);
  e2e.remove(channel);
  await e2e.timers?.clear(TIMER_E2E_PREFIX + channel);
  return {
    channel,
    deleted,
    keysLeft: core.registry.keys().filter((k) => k.channels.includes(channel)).length,
    agentsLeft: core.chats.chat(channel)?.agents?.length ?? 0,
    messagesLeft: (await core.store.inChannel(channel, 0, COUNT_CAP)).length,
    usersLeft,
  };
}

/** 闹钟到点: 还在就删。 */
export async function expireE2eRoom(core: Core, channel: string): Promise<void> {
  if (core.e2e?.get(channel)) await dropE2eRoom(core, channel);
}

/** 闹钟漏了的兜底: 建新群前顺手删掉已过期的。 */
async function sweep(core: Core, now: number): Promise<void> {
  for (const r of rooms(core).list()) if (r.expires <= now) await dropE2eRoom(core, r.channel);
}

/** 这把令牌建的, 还没过期的测试群; 别的 (含所有真实群) 一律 404。 */
function own(c: CtxReq): Row {
  const channel = decodeURIComponent(c.params[0] ?? "");
  const r = channel.startsWith(E2E_ROOM_PREFIX) ? rooms(c.core).get(channel) : null;
  if (!r || r.grant !== c.grant.id || r.expires <= Date.now()) throw new ApiFail(404, CODE_NOT_FOUND, ERR_GONE);
  return r;
}

function ttlOf(v: unknown): number {
  if (v === undefined) return E2E_TTL_DEFAULT_S;
  if (typeof v !== "number" || !Number.isInteger(v) || v < TTL_MIN_S || v > E2E_TTL_MAX_S) throw bad(`ttl 须是 ${TTL_MIN_S} 到 ${E2E_TTL_MAX_S} 秒`);
  return v;
}

/** POST /ctx/e2e-rooms: 建一次性测试群; 每把令牌同时最多 E2E_ROOMS_PER_GRANT 个, 全站最多 E2E_ROOMS_MAX 个。 */
export async function e2eCreate(c: CtxReq): Promise<Response> {
  needSend(c.grant);
  const body = ((await readJson(c.req).catch(() => ({}))) ?? {}) as Record<string, unknown>;
  const ttl = ttlOf(body.ttl);
  const now = Date.now();
  await sweep(c.core, now);
  const e2e = rooms(c.core);
  const live = e2e.list();
  const mine = live.filter((r) => r.grant === c.grant.id);
  if (mine.length >= E2E_ROOMS_PER_GRANT) throw new ApiFail(409, CODE_CONFLICT, `这把令牌已有测试群 ${mine[0]?.channel}, 先删掉再建`);
  if (live.length >= E2E_ROOMS_MAX) throw new ApiFail(429, CODE_RATE_LIMITED, `测试群同时最多 ${E2E_ROOMS_MAX} 个, 稍后再建`);
  const channel = randomId(E2E_ROOM_PREFIX, ID_BYTES);
  if (c.core.chats.chat(channel)) throw new ApiFail(409, CODE_CONFLICT, "测试群 id 撞了, 再建一次");
  const expires = now + ttl * 1000;
  const title = `线上测试群 ${channel.slice(E2E_ROOM_PREFIX.length)}`;
  c.core.chats.patchChat(channel, { title }, now);
  e2e.add({ channel, grant: c.grant.id, expires });
  await e2e.timers?.set(TIMER_E2E_PREFIX + channel, expires);
  return json({ channel, title, expires });
}

/** GET /ctx/e2e-rooms/{群}: 剩的 key (各自走旧入口的次数), 谁在监听, 消息数。 */
export async function e2eView(c: CtxReq): Promise<Response> {
  const r = own(c);
  const core = c.core;
  const meta = core.chats.chat(r.channel);
  const uses = new Map(core.chats.legacy.list().map((u) => [u.keyId, u]));
  const keys = (meta?.agents ?? []).map((a) => {
    const u = uses.get(a.keyId);
    return { keyId: a.keyId, name: a.name, expires: core.registry.key(a.keyId)?.expires ?? r.expires, ws: u?.hits.ws?.n ?? 0, next: u?.hits.next?.n ?? 0 };
  });
  const listening = core.presence.frame(r.channel).listening.map((l) => l.name ?? l.id);
  return json({ channel: r.channel, title: meta?.title ?? r.channel, expires: r.expires, keys, listening, messages: (await core.store.inChannel(r.channel, 0, COUNT_CAP)).length } satisfies CtxE2eRoomView);
}

/** POST /ctx/e2e-rooms/{群}/keys: 颁一把只读写这个测试群的群密钥, 与群同时过期; 每群最多 E2E_KEYS_PER_ROOM 把。 */
export async function e2eAddKey(c: CtxReq): Promise<Response> {
  needSend(c.grant);
  const r = own(c);
  const body = ((await readJson(c.req).catch(() => ({}))) ?? {}) as Record<string, unknown>;
  const base = typeof body.name === "string" && body.name.trim() ? body.name.trim() : KEY_BASE;
  if ((c.core.chats.chat(r.channel)?.agents ?? []).length >= E2E_KEYS_PER_ROOM) throw new ApiFail(429, CODE_RATE_LIMITED, `每个测试群最多 ${E2E_KEYS_PER_ROOM} 把密钥`);
  const { agent, key } = await createAgent(c.core, r.channel, base, [r.channel]);
  const info = c.core.registry.key(agent.keyId);
  if (info) c.core.registry.saveKey({ ...info, channels: [r.channel], expires: r.expires });
  return json({ key, keyId: agent.keyId, name: agent.name, expires: r.expires } satisfies CtxE2eKeyCreated);
}

/** DELETE /ctx/e2e-rooms/{群}/keys/{keyId}: 删 key, 正在用它订流的连接收 4401。 */
export function e2eDropKey(c: CtxReq): Response {
  const r = own(c);
  const keyId = decodeURIComponent(c.params[1] ?? "");
  if (!(c.core.chats.chat(r.channel)?.agents ?? []).some((a) => a.keyId === keyId)) throw new ApiFail(404, CODE_NOT_FOUND, ERR_KEY_GONE);
  dropAgent(c.core, r.channel, keyId);
  return json({ ok: true, keysLeft: c.core.registry.keys().filter((k) => k.channels.includes(r.channel)).length });
}

/** POST /ctx/e2e-rooms/{群}/messages: 以颁发人身份在测试群里说一句 (叫醒 watch / next 用), 静默路由不推送。 */
export async function e2eSay(c: CtxReq): Promise<Response> {
  needSend(c.grant);
  const r = own(c);
  const body = ((await readJson(c.req).catch(() => ({}))) ?? {}) as Record<string, unknown>;
  if (typeof body.text !== "string" || !body.text.trim() || body.text.length > CTX_TEXT_MAX) throw bad("text 必填");
  const input = messageInput({ text: body.text });
  if (typeof input === "string") throw bad(input);
  input.channel = r.channel;
  // 正文里 @名字 的测试密钥记进 mentions (同群里人 @ Agent), 叫醒只等 @ 的 next --wait
  const text = body.text;
  const at = (c.core.chats.chat(r.channel)?.agents ?? []).filter((a) => text.includes(`@${a.name}`)).map((a) => MENTION_AGENT_PREFIX + a.keyId);
  if (at.length) input.mentions = at;
  // 以颁发人 (账号) 身份说: watch / next 默认只被人叫醒; 只能进本令牌建的测试群, 静默不推送
  const u = c.core.users.get(c.grant.uid);
  const source = { id: USER_SOURCE_PREFIX + c.grant.uid, name: u?.display || u?.name || c.grant.uid, type: SOURCE_TYPE_USER };
  const ev = await c.core.pipeline.fromInput(input, { source, by: c.grant.uid }, ROUTE_SELF);
  return json({ seq: ev.seq, ts: ev.ts });
}

/** POST /ctx/e2e-rooms/{群}/members: 造一次性测试成员进群 (#1295)。 */
export async function e2eMembers(c: CtxReq): Promise<Response> {
  needSend(c.grant);
  const r = own(c);
  const body = ((await readJson(c.req).catch(() => ({}))) ?? {}) as Record<string, unknown>;
  return json(await addE2eMembers(c.core, r.channel, body.count, body.names));
}

/** POST /ctx/e2e-rooms/{群}/session: 测试员 (群管理员) 的一对令牌, 登已部署 Web 看这个测试群 (#1295)。 */
export async function e2eLogin(c: CtxReq): Promise<Response> {
  needSend(c.grant);
  const r = own(c);
  return json(await e2eSession(c.core, r.channel));
}

/** DELETE /ctx/e2e-rooms/{群}: 验完就清; 回删完后剩的 key, Agent 与消息数 (都应是 0)。 */
export async function e2eDrop(c: CtxReq): Promise<Response> {
  const r = own(c);
  return json(await dropE2eRoom(c.core, r.channel));
}
