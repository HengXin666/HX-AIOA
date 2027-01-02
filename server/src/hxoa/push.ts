import { HXOA_PLUGIN, HXOA_PUSH_BATCH_S, HXOA_PUSH_EVENT_HEADER, HXOA_PUSH_KEEPALIVE_S, WORKSPACE_UPDATE_FRAME, staleMsOf, type HxoaHeartbeat, type HxoaPushMsg, type WorkspaceUpdateFrame, HXOA_PUSH_EVERY_S, HXOA_PUSH_SIG_HEADER, HXOA_PUSH_SIG_PREFIX, PATH_HXOA_PUSH, parseHxoaPushBody, type Mapping } from "@hx-aioa/protocol";
import { safeEqual } from "../auth";
import type { Core } from "../core";
import type { GrantAdvices } from "../ctx/grant-points";
import { pushBots } from "../ctx/mention";
import type { VpsStoreReq, VpsStoreRes } from "../feed-store";
import { ApiFail, json } from "../http";
import { pushPData } from "../plugins/notify";
import { pluginOff } from "../plugins/sdk/gate";
import { ACTIVITY_COLL } from "./activity-view";
import { dispatchMissing, reviewsDue, reviewsTold, takeDispatch } from "./push-dispatch";
import { observeAgents } from "./cards";
import type { HxoaHub } from "./plugin";
import { HxoaDown } from "./service";
import { beatAgents, HEADER_HXOA_NEXT, HXOA_WS_TAG_PREFIX, WS_OPEN } from "./push-live";
import type { Attachment } from "../sockets";

const MAX_BODY = 256_000;
const SECRET_BYTES = 32;
// 登记失败后多久再试: 出错 (连不上, 被拒) 10 分钟; hxoad 太老 (没有推送接口) 一天, 等它升级
const RETRY_ERROR_MS = 600_000;
const RETRY_OLD_MS = 86_400_000;
const NOT_FOUND = 404;
const ON = "1";
const enc = new TextEncoder();
const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");

/** 对原始字节算 HMAC-SHA256 (不经文本解码, 和 hxoad 签的同一串字节)。 */
export async function pushSign(secret: string, body: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return HXOA_PUSH_SIG_PREFIX + hex(await crypto.subtle.sign("HMAC", key, body));
}

const unauthorized = (t: string) => new ApiFail(401, "unauthorized", t);
const bad = (t: string) => new ApiFail(400, "bad_request", t);

/**
 * 切点 ingest.adapt 来源 hxoa 的 core: 实现: POST /api/v1/hxoa/{id}/push, 不认 bearer, 按接入 id 找登记的密钥验签。
 * 签名对原始请求体常量时间比对; 心跳的 at 不比上一次新或离服务端时间太远当重放, 回 200 不生效 (hxoad 不重试, 不必让它记错误);
 * 令牌事件按 (接入, at, 事件, 令牌) 在内存去重, 同样挡离服务端时间太远的; 不再落库 (#1355)。
 * 合批体 (#1994) 验签一次, 按批内顺序逐条走同一套处理; 全是重放才回 ignored。
 * 派活上报 (#2622) 记进主人盘面; 这条接入上报过的行有没告诉过的打回时, 回应带 reviews (docs/api/ledger-report.md)。
 */
export async function handleHxoaPush(core: Core, req: Request, conn: string, now = Date.now()): Promise<Response> {
  if (!core.l2a.on(HXOA_PLUGIN)) return pluginOff(req);
  const hub = core.l2a.get(HXOA_PLUGIN) as HxoaHub;
  const row = hub.push.get(conn);
  if (!row || !core.l2a.on(HXOA_PLUGIN, row.u) || !hub.of(row.u).conns().some((c) => c.id === conn)) return pluginOff(req);
  const raw = new Uint8Array(await req.arrayBuffer());
  if (raw.byteLength > MAX_BODY) throw new ApiFail(413, "too_large", "请求体过大");
  const sig = (req.headers.get(HXOA_PUSH_SIG_HEADER) ?? "").trim().toLowerCase();
  const secret = await hub.of(row.u).openText(row.secret);
  if (!sig || !safeEqual(sig, await pushSign(secret, raw))) throw unauthorized("推送签名不正确");
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    throw bad("推送请求体不是 JSON");
  }
  const body = parseHxoaPushBody(parsed);
  if (typeof body === "string") throw bad(body);
  if (req.headers.get(HXOA_PUSH_EVENT_HEADER) !== body.type) throw bad(`${HXOA_PUSH_EVENT_HEADER} 与 type 不一致`);
  const missing = dispatchMissing(core, row.u, conn, body.msgs);
  if (missing) throw bad(missing);
  const due = reviewsDue(core, row.u, conn);
  let took = false;
  for (const msg of body.msgs) took = (await takeMsg(core, hub, conn, msg, now)) || took;
  const told = due.length ? { reviews: reviewsTold(core, conn, due) } : {};
  if (!took) return json({ ok: true, ignored: "replay", ...told });
  const res = json({ ok: true, ...told });
  if (req.headers.get(HEADER_HXOA_NEXT) === ON && workerMay(hub, conn, now)) res.headers.set(HEADER_HXOA_NEXT, JSON.stringify({ s: secret }));
  return res;
}

/** 一条心跳, 令牌事件或派活上报生效 (原单条推送的处理, #1994 起批内逐条调); 重放返回 false。 */
async function takeMsg(core: Core, hub: HxoaHub, conn: string, msg: HxoaPushMsg, now: number): Promise<boolean> {
  if (msg.type === "dispatch") return takeDispatch(core, hub.push.get(conn)!.u, conn, msg, now);
  if (msg.type === "heartbeat") {
    if (hub.live.heartbeat(conn, msg, now) === "replay") return false;
  } else {
    if (hub.live.tokenSeen(conn, msg, now) === "replay") return false;
    hub.live.token(conn, msg);
    hub.live.touch(conn, now);
    hub.taken.event(conn, msg);
  }
  const row = hub.push.get(conn)!;
  // 收到过推送就说明登记生效了 (登记那一刻 hxoad 先推心跳, 可能比 PUT 的回应先到)
  if (row.state !== "on") hub.push.mark(conn, "on");
  hub.status.dropConn(conn);
  const changed = beatChanged(conn, msg, now, core);
  if (changed) announceConn(core, hub, conn, now);
  if (msg.type !== "heartbeat") return true;
  // 还没把总览公钥交给这台 hxoad (#1115): 收心跳时顺手补登记一次, 不等有人打开映射的群, 不加轮询; 失败 10 分钟后的心跳再试
  if (row.ov !== 1 && now - row.tried > RETRY_ERROR_MS) {
    cfgTried.set(conn, now);
    await ensurePush(hub, row.u, conn, new URL(row.url).origin, now).catch((e: unknown) => console.error("补登记总览公钥失败:", e));
  } else if (cfgStale(msg) && now - (cfgTried.get(conn) ?? -Infinity) > RETRY_CFG_MS) {
    // 登记早于 #1426 / #1994 或被面板存掉的 (心跳不带保活或合批): 同一把密钥再登记一次, 只在内存记, 不写库
    cfgTried.set(conn, now);
    await hub.of(row.u).setPush(conn, await pushBody(hub, row.url, await hub.of(row.u).openText(row.secret))).catch((e: unknown) => console.error("补登记保活/合批失败:", e));
  }
  // 进度卡跟着心跳走 (#612 P11), 只在内容变了或有节流攒下没发的卡时 (#1426 不能吞掉 dirty 的补发); 出错不影响收推送
  // 在读名单里的 "在做的活" 跟着心跳变 (#23241): 进度卡更新后把这条接入关联令牌所在群的在读推给在线端, 两端就地换, 不再每分钟回取 GET chats/{群}/ctx
  const work = changed || hub.cards.dirtyIn(conn);
  if (work) await observeAgents(core, hub, conn, beatAgents(hub.live, conn, msg).map((a) => ({ ...a, ...withGrant(hub, conn, a.tok) })), now).catch((e: unknown) => console.error("进度卡更新失败:", e));
  if (work) pushBots(core, linkedGrants(core, hub, conn));
  // 推送在线的接入不轮询 (#1428): 在线集合变了才重同步盯梢清单 (指纹没变不发 RPC), 关键节点提醒跟着心跳走
  await hub.arm(true, now).catch((e: unknown) => console.error("同步盯梢清单失败:", e));
  const c = hub.parkedConn(conn, now);
  if (c) await hub.watch.pushed(c, now, changed, c.down).catch((e: unknown) => console.error("心跳提醒失败:", e));
  return true;
}

// 心跳缺保活或合批 (#1994): 每个实例每条接入每小时最多补登记一次; 旧 hxoad 不认合批也会存下保活, 之后每小时一次 PUT (本来就醒着的请求里)
const RETRY_CFG_MS = 3_600_000;
const cfgTried = new Map<string, number>();
const cfgStale = (msg: HxoaHeartbeat): boolean => msg.keepaliveS === undefined || msg.batchS === undefined;

/** 测试用: 模拟 DO 换实例 (补登记的内存节流没了)。 */
export const forgetCfgTried = (): void => cfgTried.clear();

/** 登记推送的请求体 (首登记与补登记同一份): 每分钟检查, 保活 600 秒 (#1426), 合批 3 秒 (#1994), 总览公钥与来源 (#1115)。 */
async function pushBody(hub: HxoaHub, url: string, secret: string) {
  const origin = new URL(url).origin;
  return { url, secret, every: HXOA_PUSH_EVERY_S, keepalive: HXOA_PUSH_KEEPALIVE_S, batch: HXOA_PUSH_BATCH_S, overview_key: await hub.ovKeys.pub(), overview_origins: [origin] };
}

/** Worker 能不能替 Hub 收这台的推送 (#1806): 登记好且交过总览公钥, 没有节流攒下的进度卡, 不在断线待恢复; 否则不交密钥, 下一条照原路进 Hub。 */
function workerMay(hub: HxoaHub, conn: string, now: number): boolean {
  const row = hub.push.get(conn);
  return row?.state === "on" && row.ov === 1 && !hub.cards.dirtyIn(conn) && !hub.parkedConn(conn, now)?.down;
}

/** 接入的在线或内容变了: 群信息 "工作区" 段与活动页 (refresh.data, 代替每 5 秒轮询, #1189) 跟着重取; 只发帧, 不落库。 */
export function announceConn(core: Core, hub: HxoaHub, conn: string, now: number): void {
  core.sockets.toAllClients({ t: WORKSPACE_UPDATE_FRAME, conn } satisfies WorkspaceUpdateFrame);
  const row = hub.push.get(conn);
  if (row) pushPData(core, row.u, HXOA_PLUGIN, ACTIVITY_COLL, now);
}

/** 读副本 WS 断开 (#1426, Hub release 调): 这条接入没有别的开着的读副本连接时当场判离线并广播; 只在内存。 */
export function hxoaWsClosed(core: Core, ws: WebSocket, att: Attachment, now = Date.now()): void {
  const conn = att.hxoa;
  if (!conn || !core.l2a?.on(HXOA_PLUGIN)) return;
  const hub = core.l2a.get(HXOA_PLUGIN) as HxoaHub;
  if (core.ctx?.host?.getWebSockets(HXOA_WS_TAG_PREFIX + conn).some((w) => w !== ws && w.readyState === WS_OPEN)) return;
  hub.live.wsDown(conn, now);
  hub.status.dropConn(conn);
  announceConn(core, hub, conn, now);
}

// 每条接入上一次心跳的内容指纹 (去掉 at 与各条的 last) 与收到时刻, 在内存; 换实例后先从这条接入开着的读副本 WS 附件接上 (#1547),
// 没有开着的读副本 WS 时第一次心跳仍算变了
export type BeatMark = { sig: string; at: number };
const beats = new Map<string, BeatMark>();

/** 测试用: 模拟 DO 换实例 (内存里的指纹没了, WS 附件还在)。 */
export const forgetBeats = (): void => beats.clear();

const fnv = (s: string): string => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
};
type Relay = { readyState: number; deserializeAttachment(): unknown; serializeAttachment(v: unknown): void };
const relaysOf = (core: Core | undefined, conn: string): Relay[] =>
  ((core?.ctx?.host?.getWebSockets(HXOA_WS_TAG_PREFIX + conn) ?? []) as unknown as Relay[]).filter((w) => w.readyState === WS_OPEN && (w.deserializeAttachment() as Attachment | null)?.hxoa === conn);

/** 心跳的可见指纹 (Hub 判变没变, Worker 判吞不吞同一个, #1806): 去掉 at 与各条的 last。 */
export const beatSig = (msg: HxoaHeartbeat): string => fnv(JSON.stringify({ ...msg, at: 0, lanes: msg.lanes.map(({ last: _, ...l }) => l) }));

/** 群信息 "工作区" 段与进度卡要不要更新 (#1169 #1426): 名单变了 (created / deleted) 要, 只动在线点的令牌事件并进下一次心跳 (#1806); 心跳内容变了, 或隔了够判离线的时间又来了 (离线变在线) 才要。 */
export function beatChanged(conn: string, msg: HxoaPushMsg, now: number, core?: Core): boolean {
  if (msg.type === "token") return msg.event === "created" || msg.event === "deleted";
  if (msg.type !== "heartbeat") return false;
  const sig = beatSig(msg);
  const relays = relaysOf(core, conn);
  const was = beats.get(conn) ?? relays.map((w) => (w.deserializeAttachment() as Attachment).hxoaBeat).find((b) => b);
  const mark = { sig, at: now };
  beats.set(conn, mark);
  // 附件随休眠保留, 只在内存与宿主里, 不落库不计行
  for (const w of relays) w.serializeAttachment({ ...(w.deserializeAttachment() as Attachment), hxoaBeat: mark });
  return !was || was.sig !== sig || now - was.at > staleMsOf(msg.keepaliveS);
}

/** 这条接入上关联的外接令牌 (还在的)。 */
const linkedGrants = (core: Core, hub: HxoaHub, conn: string) => [...new Set(hub.mappings.links(conn).map((l) => l.grant))].flatMap((id) => core.ctx.store.grant(id) ?? []);

const withGrant = (hub: HxoaHub, conn: string, tok: string) => {
  const grant = hub.mappings.linkOf(conn, tok)?.grant;
  return grant ? { grant } : {};
};

const due = (state: string, tried: number, now: number) => (state === "old" ? now - tried > RETRY_OLD_MS : state !== "on" && now - tried > RETRY_ERROR_MS);

/**
 * 给这条接入在 hxoad 登记推送 (PUT /v1/admin/push), 密钥每个账号每台 hxoad 一把, 已有就沿用。
 * 先落库再登记: hxoad 存好就立刻推心跳, 不先存的话第一条验不过。hxoad 太老回 404 记 old, 照旧轮询。
 * eager: 建映射时不等重试间隔 (已登记好的照样跳过)。
 */
export async function ensurePush(hub: HxoaHub, uid: string, conn: string, origin: string, now: number, eager = false): Promise<void> {
  const url = origin.replace(/\/+$/, "") + PATH_HXOA_PUSH.replace("{id}", conn);
  const row = hub.push.get(conn);
  // 已登记好但还没交过总览公钥的 (#1115 P2 之前登记的) 再登记一次
  if (row && row.u === uid && row.url === url && ((row.state === "on" && (row.ov === 1 || now - row.tried < RETRY_ERROR_MS)) || (row.state !== "on" && !eager && !due(row.state, row.tried, now)))) return;
  const svc = hub.of(uid);
  const sealed = row && row.u === uid ? row.secret : await svc.sealText(hex(crypto.getRandomValues(new Uint8Array(SECRET_BYTES))));
  hub.push.save({ conn, u: uid, secret: sealed, url, state: "pending", tried: now, error: "" });
  try {
    const got = await svc.setPush(conn, await pushBody(hub, url, await svc.openText(sealed)));
    hub.push.mark(conn, "on");
    // 老 hxoad 不认总览字段 (回应里没有 has_overview_key): 记 0, 10 分钟后再试, 升级后自动补上
    hub.push.markOv(conn, got.push?.has_overview_key === true);
  } catch (e) {
    const old = e instanceof ApiFail && e.status === NOT_FOUND;
    hub.push.mark(conn, old ? "old" : "error", old ? "" : e instanceof Error ? e.message : String(e));
  }
}

/** 映射用过的接入不再被任何映射用时关掉推送; hxoad 连不上也照样忘掉本地登记 (它再推过来验不过签)。 */
export async function dropPush(hub: HxoaHub, m: Pick<Mapping, "owner" | "binds">): Promise<void> {
  for (const conn of new Set(m.binds.map((b) => b.conn))) {
    if (hub.mappings.usesConn(conn) || !hub.push.get(conn)) continue;
    hub.push.drop(conn);
    hub.live.drop(conn);
    await hub.of(m.owner).setPush(conn, { url: "" }).catch(() => undefined);
  }
}

/** 这个账号推送开着的 hxoad (#1407 #1439 #1456): 在线的在前; 刚唤醒的实例还没收到心跳 (unknown) 也试, 排在后面; 明确离线的不试。 */
export const onlineConns = (hub: HxoaHub, uid: string, now = Date.now()): string[] => {
  const on = hub.of(uid).bases().filter(({ id }) => hub.push.get(id)?.u === uid && hub.push.get(id)?.state === "on");
  const by = (p: string) => on.filter(({ id }) => hub.live.presence(id, now) === p).map(({ id }) => id);
  return [...by("online"), ...by("unknown")];
};

/** 切点 cloud-agent.bridge.watch 上 hxoa 插件的一层 (#1407): 交给这个账号推送开着且此刻在线的一台 hxoad 盯会话, 老版本 (404) 或连不上换下一台, 都不行交给下一层。 */
export const WATCH_ASPECTS: GrantAdvices<HxoaHub> = {
  "cloud-agent.bridge.watch": async (hub, jp, next) => {
    const { uid, ...turn } = jp.input;
    const svc = hub.of(uid);
    for (const id of onlineConns(hub, uid)) {
      try {
        await svc.watchTurn(id, turn);
        return { by: id };
      } catch (e) {
        console.warn("hxoad 接手盯梢失败:", e instanceof Error ? e.message : String(e));
      }
    }
    return next();
  },
};

// 存插件数据的那台 hxoad (#1441): 推送已登记的接入里名字带 VPS 的优先, 再按 id; 固定一台, 不按在线换, 免得两台分叉
function storeConn(hub: HxoaHub, uid: string): string | undefined {
  const ok = hub.of(uid).bases().filter((b) => hub.push.get(b.id)?.u === uid && hub.push.get(b.id)?.state === "on");
  return ok.sort((a, b) => Number(/vps/i.test(b.name)) - Number(/vps/i.test(a.name)) || (a.id < b.id ? -1 : 1))[0]?.id;
}

const query = (o: Record<string, string | number>) => new URLSearchParams(Object.entries(o).map(([k, v]): [string, string] => [k, String(v)])).toString();

async function pstoreCall(hub: HxoaHub, uid: string, id: string, ns: string, req: VpsStoreReq): Promise<VpsStoreRes> {
  const svc = hub.of(uid);
  const n = encodeURIComponent(ns);
  if (req.op === "get") return (await svc.pstore(id, n, "POST", "/get", { keys: req.keys })) as VpsStoreRes;
  // ttl_s 0: 永久命名空间, hxoad 不过期, 不因上限丢条
  if (req.op === "put") return (await svc.pstore(id, n, "PUT", "", { records: req.records, ttl_s: 0 })) as VpsStoreRes;
  if (req.op === "list") return (await svc.pstore(id, n, "GET", `?${query({ order: "rev", since: req.since, seg: req.seg, limit: req.limit })}`)) as VpsStoreRes;
  return (await svc.pstore(id, n, "DELETE", `?${query({ seg: req.seg })}`)) as VpsStoreRes;
}

/** 切点 store.vps.call 上 hxoa 插件的一层 (#1441): 转主人固定的一台 hxoad 的 pstore; 没有登记推送的接入交给下一层 (core 回 503), 连不上回 503。 */
export const STORE_ASPECTS: GrantAdvices<HxoaHub> = {
  // #23241: 交接包由 Worker 直连同一台 hxoad 的 pstore; 给地址与库里那份加密过的管理令牌 (不解密)
  "store.vps.reach": async (hub, jp, next) => {
    const id = storeConn(hub, jp.input.uid);
    const r = id ? hub.of(jp.input.uid).sealedReach(id) : null;
    return r ?? next();
  },
  "store.vps.call": async (hub, jp, next) => {
    const { uid, ns, req } = jp.input;
    const id = storeConn(hub, uid);
    if (!id) return next();
    try {
      return await pstoreCall(hub, uid, id, ns, req);
    } catch (e) {
      if (e instanceof HxoaDown) throw new ApiFail(503, "vps_store", `VPS 存储连不上: ${e.message}`);
      throw e;
    }
  },
};
