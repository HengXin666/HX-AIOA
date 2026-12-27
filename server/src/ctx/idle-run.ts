import { BOARD_GROUP, CTX_MENTION_PREFIX, IDLE_SOURCE, TODO_PLUGIN, boardItemOf, ctxMention, type CtxIdleItem, type CtxIdleLast, type CtxIdleRun, type CtxIdleRunReq, type CtxIdleScan } from "@hx-aioa/protocol";
import { messageInput } from "../api-events";
import { CODE_FORBIDDEN, MAX_TEXT_LENGTH } from "../constants";
import { ApiFail, json, readJson } from "../http";
import { errCtxPermMissing } from "./constants";
import type { CtxReq } from "./route";
import { aop } from "../aop/run";
import type { Core } from "../core";
import { graphql } from "../gh/client";
import { ghOf as ghHub, ghUsers } from "../gh/gate";
import { todoSvc } from "../plugins/todo-svc";
import { hintRoute } from "../rules/engine";
import { listTopics } from "../topic/service";
import { swapLate } from "./auto-swap";
import { failRows } from "./dispatch-fail";
import type { GrantPoints } from "./grant-points";
import { ghKey, idleChunks, idleDue, idleJudge, idleText, type IdleBoard, type IdleTopic } from "./idle-watch";
import { liveBridges } from "./pool";

// 无人干活对账 (#1783): 搭半小时 cron, 判卡点经切点 ctx.idle.scan, 送达经 ctx.idle.alert; 去重记录一条 DO KV, 只在送了提醒时写
const KEY_SENT = "idle_watch_sent";
// #1853 d13: 上一轮对账记录 (判了几条, 去重几条, 每群发给谁 / 消息 seq / 为什么没发), 每轮一次 put
const KEY_LAST = "idle_watch_last";
const PERM = "dispatch";
const BRIDGE_KIND = "cloud-user";
const GH_CHUNK = 40;
const ROUTE = hintRoute("quiet", IDLE_SOURCE.name);
type P<K extends keyof GrantPoints> = GrantPoints[K];

const lit = (v: string) => JSON.stringify(v);

/** 已关闭或已合入的 GitHub issue / PR: 主人优先的授权账号, 每批 40 个一次 GraphQL; 没授权或出错的当作没关, 不提示结单。 */
export async function ghClosed(core: Core, keys: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  const uid = ghUsers(core)[0];
  if (!uid || !keys.length) return out;
  for (let i = 0; i < keys.length; i += GH_CHUNK) {
    const byRepo = new Map<string, number[]>();
    for (const k of keys.slice(i, i + GH_CHUNK)) {
      const [repo, n] = k.split("#") as [string, string];
      byRepo.set(repo, [...(byRepo.get(repo) ?? []), Number(n)]);
    }
    const q = [...byRepo].map(([repo, nums], ri) => {
      const [owner, name] = repo.split("/") as [string, string];
      return `r${ri}: repository(owner: ${lit(owner)}, name: ${lit(name)}) { nameWithOwner ${nums.map((n) => `n${n}: issueOrPullRequest(number: ${n}) { ... on Issue { state } ... on PullRequest { state } }`).join(" ")} }`;
    });
    const data = await ghHub(core)
      .of(uid)
      .withToken((t) => graphql(t, `query { ${q.join(" ")} }`))
      .catch((e: unknown) => (console.error("议题关联状态查不到:", e), {} as Record<string, unknown>));
    for (const r of Object.values(data)) {
      if (!r || typeof r !== "object") continue;
      const repo = String((r as { nameWithOwner?: unknown }).nameWithOwner ?? "").toLowerCase();
      for (const [k, v] of Object.entries(r)) if (k.startsWith("n") && v && typeof v === "object" && (v as { state?: unknown }).state !== undefined && (v as { state?: unknown }).state !== "OPEN") out.add(`${repo}#${k.slice(1)}`);
    }
  }
  return out;
}

/** ctx.idle.scan 的 core: 主人的桥接, 调度令牌所在群的进行中议题, 派活失败记录, 看板, 议题关联的 GitHub 状态, 交给 idleJudge 判。 */
export const scanCore =
  (core: Core, sink?: { dropped?: number }) =>
  async ({ uid, now }: P<"ctx.idle.scan">["in"]): Promise<CtxIdleScan> => {
    const live = core.ctx.store.grants(uid).filter((g) => g.expires > now);
    const grants = live.filter((g) => g.scope.kind === "room");
    // 议题是还在的调度令牌开的才 @ 它; 令牌过期或开的是桥接干活的, 改 @ 本群调度令牌
    const opener = new Set(live.filter((g) => g.kind !== BRIDGE_KIND).map((g) => ctxMention(g.id)));
    const bridges = liveBridges(core, uid, now).map((x) => x.b);
    const dispatchers = new Map<string, string[]>();
    const leadRoom = new Map<string, string>();
    for (const g of grants) {
      const room = (g.scope as { channel: string }).channel;
      leadRoom.set(g.id, room);
      if (g.kind !== BRIDGE_KIND && g.perms.includes(PERM)) dispatchers.set(room, [...(dispatchers.get(room) ?? []), g.id]);
    }
    const rooms = [...new Set([...bridges.map((b) => b.room), ...dispatchers.keys()])];
    const topics: IdleTopic[] = [];
    for (const room of rooms) for (const t of (await listTopics(core, room, uid, false)).topics) if (t.status === "open") topics.push({ id: t.id, room: t.room, title: t.title, by: t.by.startsWith(CTX_MENTION_PREFIX) && !opener.has(t.by) ? "" : t.by, last: t.last, links: t.links });
    let board: IdleBoard[] = [];
    if (core.kernel.isEnabled(uid, TODO_PLUGIN)) {
      const rows = todoSvc(core).todos.list(BOARD_GROUP, uid);
      const byId = new Map(rows.map((t) => [t.id, t]));
      board = rows.flatMap((t) => boardItemOf(t, "", byId) ?? []);
    }
    const keys = [...new Set(topics.flatMap((t) => t.links.flatMap((l) => ghKey(l.url) ?? [])))];
    return idleJudge({ now, topics, bridges, fails: failRows(core, uid), board, closed: await ghClosed(core, keys), dispatchers, leadRoom }, sink);
  };

// 切点出参只有 sent; 消息 seq 与拒发原因经 sink 带回本轮记录 (切面短路时没有)
type AlertSink = { seq?: number; error?: string };
const errOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** ctx.idle.alert 的 core: 以 "调度提醒" 的身份在群里发一条静音消息, 只 @ 调度方 (不推送, 不私聊主人)。 */
export const alertCore =
  (core: Core, sink: AlertSink = {}) =>
  async ({ uid, room, to, text }: P<"ctx.idle.alert">["in"]): Promise<P<"ctx.idle.alert">["out"]> => {
    const input = messageInput({ text });
    if (typeof input === "string") return (sink.error = `${input} (${text.length} 字)`), { sent: false };
    const env = await core.pipeline.fromInput({ ...input, channel: room, mentions: to }, { source: { ...IDLE_SOURCE }, sourceInfo: null, by: uid }, ROUTE);
    if (typeof env?.seq === "number") sink.seq = env.seq;
    return { sent: true };
  };

export type IdleOpt = { force?: boolean };

/** 判卡点, 去重 (force 不去重), 按群分条送; 每条结果记进 run, 只把送成的键记为已提醒。 */
async function idleSend(core: Core, storage: DurableObjectStorage, uid: string, now: number, opt: IdleOpt, run: CtxIdleRun): Promise<void> {
  const judged: { dropped?: number } = {};
  const scan = await aop.run(core, "ctx.idle.scan", { uid, now }, scanCore(core, judged));
  run.items = scan.items.length;
  for (const i of scan.items) run.byKind[i.kind] = (run.byKind[i.kind] ?? 0) + 1;
  if (judged.dropped !== undefined) run.skippedNoTo = judged.dropped;
  const prev = (await storage.get<Record<string, number>>(KEY_SENT)) ?? {};
  const fresh = idleDue(scan.items, prev, now).due;
  const due = opt.force ? scan.items : fresh;
  run.deduped = scan.items.length - fresh.length;
  run.due = due.length;
  if (!due.length) return;
  const sent = idleDue([], prev, now).sent; // 只留没过期的, 送成的再记
  const byRoom = new Map<string, CtxIdleItem[]>();
  for (const i of due) byRoom.set(i.room, [...(byRoom.get(i.room) ?? []), i]);
  for (const [room, all] of byRoom) {
    const toIds = [...new Set(all.flatMap((i) => i.to))];
    const names = toIds.map((m) => core.ctx.store.grant(m.slice(m.indexOf(":") + 1))?.name ?? m);
    const parts = idleChunks(names, all, scan.idleAll, MAX_TEXT_LENGTH);
    for (const [n, items] of parts.entries()) {
      const to = [...new Set(items.flatMap((i) => i.to))];
      const row: CtxIdleRun["rooms"][number] = { room, ...(parts.length > 1 ? { part: n + 1 } : {}), to: to.map((m) => names[toIds.indexOf(m)] ?? m), toIds: to, keys: items.map((i) => i.key), sent: false };
      const sink: AlertSink = {};
      try {
        row.sent = (await aop.run(core, "ctx.idle.alert", { uid, room, to, items, text: idleText(row.to, items, scan.idleAll && n === 0) }, alertCore(core, sink))).sent;
      } catch (e) {
        sink.error = errOf(e);
      }
      if (sink.seq !== undefined) row.seq = sink.seq;
      if (sink.error) row.error = sink.error;
      else if (!row.sent) row.error = "切面静默 (sent: false)";
      if (row.sent) for (const k of row.keys) sent[k] = now;
      run.rooms.push(row);
    }
  }
  await storage.put(KEY_SENT, sent);
}

/** cron 调 (也可经 POST /ctx/idle 手动跑): 先自动换人, 再判卡点送提醒; 本轮记录存 KEY_LAST 并返回, 出错不抛。 */
export async function idleWatch(core: Core, storage: DurableObjectStorage, now = Date.now(), opt: IdleOpt = {}): Promise<CtxIdleRun> {
  const uid = core.users.ownerId();
  // 先自动换掉没报到超时与没开工的 (#1853), 换完再判卡点, 提醒里就是换过之后的样子
  await swapLate(core, uid, now).catch((e: unknown) => console.warn("对账自动换人失败:", e));
  const run: CtxIdleRun = { at: now, ...(opt.force ? { force: true as const } : {}), items: 0, byKind: {}, due: 0, deduped: 0, rooms: [] };
  await idleSend(core, storage, uid, now, opt, run).catch((e: unknown) => ((run.error = errOf(e)), console.error("无人干活对账失败:", e)));
  for (const r of run.rooms) if (r.error) console.error("对账提醒没发出:", r.room, r.error);
  await storage.put(KEY_LAST, run);
  return run;
}

const PERM_IDLE = "dispatch";
const need = (c: CtxReq) => {
  if (!c.grant.perms.includes(PERM_IDLE)) throw new ApiFail(403, CODE_FORBIDDEN, errCtxPermMissing(PERM_IDLE));
};

/** GET /ctx/idle (#1853 d13): 要 dispatch; 上一轮对账记录, 没跑过给 null。 */
export async function idleLast(c: CtxReq): Promise<Response> {
  need(c);
  return json({ run: (await c.core.config.storage.get<CtxIdleRun>(KEY_LAST)) ?? null } satisfies CtxIdleLast);
}

/** POST /ctx/idle {force?}: 要 dispatch; 立即跑一轮 (force 忽略 3 小时去重), 返回本轮记录。 */
export async function idleRun(c: CtxReq): Promise<Response> {
  need(c);
  const body = ((await readJson(c.req)) ?? {}) as CtxIdleRunReq;
  return json({ run: await idleWatch(c.core, c.core.config.storage, Date.now(), { force: body.force === true }) } satisfies CtxIdleLast);
}
