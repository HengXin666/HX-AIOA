import { AGENT_KIND_CAPS, BOARD_GROUP, localFailCounts, CTX_MENTION_PREFIX, IDLE_LOG_MAX, IDLE_SOURCE, TODO_PLUGIN, boardItemOf, ctxMention, type CtxIdleItem, type CtxIdleRound, type CtxIdleScan, type CtxIdleSent, type CtxIdleShadow, type CtxIdleStale, type HubShadowHit, type HubSnapshot } from "@hx-aioa/protocol";
import { messageInput } from "../api-events";
import { MAX_TEXT_LENGTH } from "../constants";
import { aop } from "../aop/run";
import type { Core } from "../core";
import { graphql } from "../gh/client";
import { ghOf as ghHub, ghUsers } from "../gh/gate";
import { todoSvc } from "../plugins/todo-svc";
import { hintRoute } from "../rules/engine";
import { listTopics } from "../topic/service";
import { leaseShadow } from "../topic/track";
import { swapLate } from "./auto-swap";
import { replaceSweep } from "./replace";
import { failRows } from "./dispatch-fail";
import { escalateCore, HUB_WHY, itemOf, levelOf, shadowCore } from "./escalate";
import { hubThreadEscalate } from "./thread";
import { hubDetect } from "./hub-detect";
import { hopTake } from "./hub-hop";
import { hubSnap } from "./hub-snap";
import type { GrantPoints } from "./grant-points";
import { ghKey, idleChunks, idleDue, idleJudge, idleText, leadKey, ownerNameOf, staleOf, topicWaitOf, type IdleBoard, type IdleTopic } from "./idle-watch";
import { liveBridges } from "./pool";
import { advanceRound } from "./advance";
import { stallRound } from "./stall";
import { IDLE_LOG_KEY } from "./constants";
import { localBeats, localSwapShadow } from "./local-swap";
import { localLostAfter } from "./local-pool";

// 无人干活对账 (#1783): 搭半小时 cron, 判卡点经切点 ctx.idle.scan, 送达经 ctx.idle.alert; 去重记录一条 DO KV, 只在送了提醒时写
const KEY_SENT = "idle_watch_sent";
/** 送达簿 (#1918): 最近 IDLE_LOG_MAX 轮对账送了什么, 发给谁, 没送的为什么; 新的在前 (键在 constants.ts)。 */
export { IDLE_LOG_KEY };
const BY_CRON = "cron";
const PERM = "dispatch";
const GH_CHUNK = 40;
const ROUTE = hintRoute("quiet", IDLE_SOURCE.name);
type P<K extends keyof GrantPoints> = GrantPoints[K];

const lit = (v: string) => JSON.stringify(v);
const sameKeys = (a: Record<string, number>, b: Record<string, number>) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => k in b);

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

/** 真派活的人 (#1918): 每个桥接最近一回合那条 @ 的发送者, 是还在的外接令牌且不是它自己; 按 "群#议题" 与 "群#" 归。 */
export async function leadsOf(core: Core, list: ReturnType<typeof liveBridges>, now: number): Promise<Map<string, string[]>> {
  const seqs = [...new Set(list.flatMap((x) => (x.last?.seq ? [x.last.seq] : [])))];
  const from = new Map((seqs.length ? await core.store.bySeqs(seqs) : []).map((e) => [e.seq, e.source?.id ?? ""]));
  const out = new Map<string, string[]>();
  const add = (k: string, v: string) => out.set(k, [...new Set([...(out.get(k) ?? []), v])]);
  for (const x of list) {
    const by = x.last?.seq ? from.get(x.last.seq) : undefined;
    if (!by?.startsWith(CTX_MENTION_PREFIX) || by === ctxMention(x.g.id)) continue;
    const g = core.ctx.store.grant(by.slice(CTX_MENTION_PREFIX.length));
    if (!g || g.expires <= now) continue;
    add(leadKey(x.b.room, x.b.topic), by);
    add(leadKey(x.b.room), by);
  }
  return out;
}

/** ctx.idle.scan 的 core: 主人的桥接, 调度令牌所在群的进行中议题, 派活失败记录, 看板, 议题关联的 GitHub 状态, 交给 idleJudge 判。 */
export const scanCore =
  (core: Core) =>
  async ({ uid, now }: P<"ctx.idle.scan">["in"]): Promise<CtxIdleScan> => {
    const all = core.ctx.store.grants(uid);
    const live = all.filter((g) => g.expires > now);
    const grants = live.filter((g) => g.scope.kind === "room");
    // 议题是桥接干活的开的不算开启人; 开启人失效 (过期, 换了新令牌, 收不到 @) 由 staleOf 认, 往下一层找 (#28936)
    const worker = new Set(live.filter((g) => AGENT_KIND_CAPS[g.kind].bridged).map((g) => ctxMention(g.id)));
    const live2 = liveBridges(core, uid, now);
    const bridges = live2.map((x) => x.b);
    const leads = await leadsOf(core, live2, now);
    const dispatchers = new Map<string, string[]>();
    const leadRoom = new Map<string, string>();
    for (const g of grants) {
      const room = (g.scope as { channel: string }).channel;
      leadRoom.set(g.id, room);
      if (!AGENT_KIND_CAPS[g.kind].bridged && g.perms.includes(PERM)) dispatchers.set(room, [...(dispatchers.get(room) ?? []), g.id]);
    }
    const rooms = [...new Set([...bridges.map((b) => b.room), ...dispatchers.keys()])];
    const topics: IdleTopic[] = [];
    for (const room of rooms) for (const t of (await listTopics(core, room, uid, false, undefined, false)).topics) if (t.status === "open") topics.push({ id: t.id, room: t.room, title: t.title, by: worker.has(t.by) ? "" : t.by, last: t.last, links: t.links, ...(t.state ? { state: t.state } : {}), ...(t.owner ? { owner: t.owner } : {}), ...(t.delivery ? { delivery: t.delivery } : {}) });
    let board: IdleBoard[] = [];
    if (core.kernel.isEnabled(uid, TODO_PLUGIN)) {
      const rows = todoSvc(core).todos.list(BOARD_GROUP, uid);
      const byId = new Map(rows.map((t) => [t.id, t]));
      board = rows.flatMap((t) => boardItemOf(t, "", byId) ?? []);
    }
    const keys = [...new Set(topics.flatMap((t) => t.links.flatMap((l) => ghKey(l.url) ?? [])))];
    const ids = [...topics.map((t) => t.by), ...[...leads.values()].flat(), ...[...dispatchers.values()].flat().map(ctxMention), ...board.flatMap((r) => (r.leadId ? [ctxMention(r.leadId)] : []))];
    const stale = staleOf(all, ids, uid, now);
    const waitOf = (id: number) => topicWaitOf(core, id);
    const scan = idleJudge({ now, topics, bridges, fails: failRows(core, uid), board, closed: await ghClosed(core, keys), dispatchers, leadRoom, leads, owner: ownerNameOf(core), stale, waitOf });
    const hub = await hubScan(core, uid, now, (room) => (dispatchers.get(room) ?? []).map(ctxMention).flatMap((m) => current(stale, m)));
    const to = (i: CtxIdleItem) => i.to.length > 0 || i.hub?.level === 2;
    return { ...scan, items: [...scan.items, ...hub.items.filter(to)], noTo: [...(scan.noTo ?? []), ...hub.items.filter((i) => !to(i))], ...(hub.shadow.length ? { shadow: hub.shadow } : {}) };
  };

// 失效的调度方不 @, 换了新令牌的 @ 新的 (#28936, 与 idleJudge 同一判据)
const current = (stale: ReadonlyMap<string, CtxIdleStale>, m: string): string[] => {
  const s = stale.get(m);
  return !s ? [m] : s.to && !stale.has(s.to) ? [s.to] : [];
};

/** Hub 检测 (#2421) 与无人干活同一轮: 线程与账本快照经 hub.detect 判, hub.shadow 定只记还是放行, 放行的经 hub.escalate 折成卡点; 第二级看第一级送出多久 (同一份去重记录)。 */
export async function hubScan(core: Core, uid: string, now: number, toOf: (room: string) => string[]): Promise<{ items: CtxIdleItem[]; shadow: HubShadowHit[] }> {
  // 线程 (L3 #2425), 账本与租约 (L2 #2423), 本地阻塞 (L4 #2419) 由 hub-snap.ts 现取, hop 超限另取; 取快照出错只记日志, 退回空快照, 不挡这一轮; 插件可在 hub.detect 上改快照
  const snap: HubSnapshot = { ...snapOf(core, uid, now), hops: await hopTake(core.config?.storage) };
  const { hits } = await aop.run(core, "hub.detect", { uid, snap, now }, async (x) => ({ hits: hubDetect(x.snap, x.now) }));
  if (!hits.length) return { items: [], shadow: [] };
  const { shadow, pass } = await aop.run(core, "hub.shadow", { uid, hits }, shadowCore());
  const sent = pass.length ? ((await core.config.storage.get<Record<string, number>>(KEY_SENT)) ?? {}) : {};
  const items: CtxIdleItem[] = [];
  for (const hit of pass) {
    const level = levelOf(sent[hit.key], now);
    const out = await aop.run(core, "hub.escalate", { uid, hit, level, snap, dispatchers: toOf(hit.room) }, escalateCore());
    items.push(itemOf(hit, level, out));
  }
  return { items, shadow };
}

const EMPTY_SNAP = { threads: [], ledgers: [], blocked: [] };
function snapOf(core: Core, uid: string, now: number): Omit<HubSnapshot, "hops"> {
  try {
    return hubSnap(core, uid, now);
  } catch (e) {
    console.warn("Hub 检测快照没取到:", e);
    return EMPTY_SNAP;
  }
}

/** ctx.idle.alert 的 core: 以 "调度提醒" 的系统身份在群里发一条静音消息, 只 @ 调度方 (不推送, 不私聊主人); 不带主人的 by, 免得两端画成主人本人发的 (#2053); 回消息 seq 进送达簿。 */
export const alertCore =
  (core: Core) =>
  async ({ room, to, text }: P<"ctx.idle.alert">["in"]): Promise<P<"ctx.idle.alert">["out"]> => {
    const input = messageInput({ text });
    if (typeof input === "string") return { sent: false };
    const ev = await core.pipeline.fromInput({ ...input, channel: room, mentions: to }, { source: { ...IDLE_SOURCE }, sourceInfo: null }, ROUTE);
    return { sent: true, seq: ev?.seq ?? 0 };
  };

/** 线程里发第一级 escalate: 回消息 seq, 发不了回 null。 */
export type HubThreadSend = (core: Core, item: CtxIdleItem & { thread: string }, now: number) => Promise<number | null>;
export type IdleOpt = { by?: string; force?: boolean; thread?: HubThreadSend };

/** 默认: 以系统身份在线程里发给全部总调度 (多收件人 #2545, 同原卡点 @ 全部), 正文同卡点。 */
export const hubThreadSend: HubThreadSend = (core, i, now) => hubThreadEscalate(core, i.thread, { why: HUB_WHY[i.kind as keyof typeof HUB_WHY], to: i.to, text: i.text }, now);

async function threadSend(core: Core, i: CtxIdleItem, now: number, send: HubThreadSend): Promise<number | null> {
  if (i.hub?.level !== 1 || !i.thread || !i.to.length || !(i.kind in HUB_WHY)) return null;
  return send(core, { ...i, thread: i.thread }, now).catch((e: unknown) => (console.warn(`Hub 升级没在线程 ${i.thread} 里发出, 退回卡点:`, e), null));
}

/** 影子事件 (#2423): 负责人租约本该到期交回的议题 (切点 topic.owner.lease, apply 恒假不改卡), 每个进行中议题距上次真进展多久; 跟着送达簿一起存, 不另写库。 */
function shadowOf(core: Core, uid: string, now: number): CtxIdleShadow {
  const rooms = new Set(core.ctx.store.grants(uid).flatMap((g) => (g.scope.kind === "room" ? [g.scope.channel] : [])));
  const out: CtxIdleShadow = { lease: [], progress: [] };
  for (const room of rooms)
    for (const t of core.chats.topics.list(room, ["open"])) {
      const l = t.owner ? leaseShadow(core, t, now) : null;
      if (l?.expired && t.owner) out.lease.push({ topic: t.id, owner: t.owner.id, over: l.over, ...(l.to ? { to: l.to } : {}) });
      if (t.lastProgressAt) out.progress.push({ topic: t.id, age: now - t.lastProgressAt });
    }
  return out;
}

// 送达簿 (#1918) 一个 DO KV 值的体积上限 (#2604): Hub 是 SQLite 后端, 单值上限 8 MB (旧 KV 后端 128 KiB);
// 每轮带进行中议题的 topicShadow, 本地心跳, 影子命中等, 议题与令牌多了整份会变大: 超了 put 抛错, 送达簿停更, GET /ctx/idle 也越拉越大
/** 整份送达簿 JSON 最多这么多字节; 按新到旧留, 超了丢最旧的轮。 */
export const IDLE_LOG_BYTES = 1024 * 1024;
/** 单轮本身就超上限时 (几千条命中才会), 每个列表只留前这么多条。 */
export const IDLE_ROUND_LIST_MAX = 200;

const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;

/** 单轮列表截短: 顶层与 topicShadow 下的数组各留前 IDLE_ROUND_LIST_MAX 条, 计数字段 (items, localFails) 照旧是全量。 */
export function trimRound(r: CtxIdleRound): CtxIdleRound {
  const cut = <T>(a: T[] | undefined) => (a && a.length > IDLE_ROUND_LIST_MAX ? a.slice(0, IDLE_ROUND_LIST_MAX) : a);
  const out = Object.fromEntries(Object.entries(r).map(([k, v]) => [k, Array.isArray(v) ? cut(v) : v])) as CtxIdleRound;
  if (r.topicShadow) out.topicShadow = { lease: cut(r.topicShadow.lease) ?? [], progress: cut(r.topicShadow.progress) ?? [] };
  return out;
}

/** 这一轮放最前, 接上旧的: 最多 IDLE_LOG_MAX 轮, 且整份不超过 maxBytes (最新这一轮总留着, 必要时截短)。 */
export function idleLogNext(round: CtxIdleRound, log: readonly CtxIdleRound[], maxBytes = IDLE_LOG_BYTES): CtxIdleRound[] {
  const head = bytes(round) > maxBytes ? trimRound(round) : round;
  const out = [head];
  let used = bytes(head) + 2;
  for (const r of log.slice(0, IDLE_LOG_MAX - 1)) {
    used += bytes(r) + 1;
    if (used > maxBytes) break;
    out.push(r);
  }
  return out;
}

/** 跑一轮对账: 判卡点, 去重 (force 跳过), 按群各送一条, 这一轮写进送达簿并返回。 */
export async function idleRound(core: Core, storage: DurableObjectStorage, now = Date.now(), opt: IdleOpt = {}): Promise<CtxIdleRound> {
  const uid = core.users.ownerId();
  // 先自动换掉没报到超时与没开工的 (#1853), 换完再判卡点, 提醒里就是换过之后的样子
  // 卡上写明等主人评审 / 本人动作的议题不自动换人 (#27783: 点头前不占人)
  const owner = ownerNameOf(core);
  await swapLate(core, uid, now, (topic) => topicWaitOf(core, topic) !== null).catch((e: unknown) => console.warn("对账自动换人失败:", e));
  // 本地令牌 (#2419 #2492): 影子期只记本该换, 这一轮的记录与按失败分类的计数写进送达簿
  const lostAfter = await localLostAfter(core);
  const local = await localSwapShadow(core, uid, now, lostAfter).catch((e: unknown) => (console.warn("本地 Agent 影子换人判定失败:", e), []));
  const beats = (() => {
    try {
      return localBeats(core, uid, now, lostAfter); // 失联判定的影子: 各本地令牌静默多久
    } catch (e) {
      console.warn("本地 Agent 心跳没记上:", e);
      return [];
    }
  })();
  await replaceSweep(core, uid, now).catch((e: unknown) => console.warn("对账替换收尾失败:", e)); // 无损替换 (#2153): 没报到超时回滚, 宽限到点收尾, 出错不挡这一轮
  // 推进器 (#2424): 前置都 done 的看板行先派 (默认影子只记), 再判卡点; 停滞指纹只记候选; 出错不挡这一轮
  const adv = await advanceRound(core, uid, now).catch((e: unknown) => (console.warn("推进器这一轮没跑成:", e), null));
  const stall = await stallRound(core, uid).catch((e: unknown) => (console.warn("停滞判定没跑成:", e), []));
  const scan = await aop.run(core, "ctx.idle.scan", { uid, now }, scanCore(core));
  const before = (await storage.get<Record<string, number>>(KEY_SENT)) ?? {};
  const { due, sent } = idleDue(scan.items, opt.force ? {} : before, now);
  const dueKeys = new Set(due.map((i) => i.key));
  const round: CtxIdleRound = {
    at: now,
    by: opt.by ?? BY_CRON,
    force: !!opt.force,
    items: scan.items.length,
    sent: [],
    skipped: [
      ...scan.items.filter((i) => !dueKeys.has(i.key)).map((i) => ({ key: i.key, room: i.room, ...(i.topic ? { topic: i.topic } : {}), why: "dedupe" as const })),
      ...(scan.noTo ?? []).map((i) => ({ key: i.key, room: i.room, ...(i.topic ? { topic: i.topic } : {}), why: "no_dispatcher" as const })),
    ],
  };
  const ok = new Set<string>();
  const nameOf = (m: string) => core.ctx.store.grant(m.slice(m.indexOf(":") + 1))?.name ?? m;
  // Hub 第一级有线程的在线程里发 escalate (#2421 ②), 线程不在, 已结束或发失败的退回卡点; 没线程的 (hop 超限, 租约过期) 照旧走卡点
  const viaCard: CtxIdleItem[] = [];
  for (const i of due) {
    const seq = await threadSend(core, i, now, opt.thread ?? hubThreadSend);
    if (seq === null) {
      viaCard.push(i);
      continue;
    }
    round.sent.push({ room: i.room, seq, to: i.to.map(nameOf), keys: [i.key], thread: i.thread } satisfies CtxIdleSent);
    ok.add(i.key);
  }
  const byRoom = new Map<string, CtxIdleItem[]>();
  for (const i of viaCard) byRoom.set(i.room, [...(byRoom.get(i.room) ?? []), i]);
  const shadow = (() => {
    try {
      return shadowOf(core, uid, now);
    } catch (e) {
      console.warn("对账影子事件没记上:", e); // 只记不判, 出错不挡这一轮
      return null;
    }
  })();
  if (shadow && (shadow.lease.length || shadow.progress.length)) round.topicShadow = shadow;
  if (adv && (adv.advanced.length || stall.length)) round.advance = { ...adv, ...(stall.length ? { stall } : {}) };
  if (scan.shadow?.length) round.shadow = scan.shadow;
  if (local.length) Object.assign(round, { localSwap: local, localFails: localFailCounts(local) });
  if (beats.length) round.localBeats = beats;
  if (scan.stale?.length) round.stale = scan.stale.map((s) => ({ from: nameOf(s.from), why: s.why, ...(s.to ? { to: nameOf(s.to) } : {}) }));
  // 等主人的 (#27783) 不 @ 人: to 只来自卡点
  const toOf = (part: CtxIdleItem[]) => [...new Set(part.flatMap((i) => (i.kind === "wait" ? [] : i.to)))];
  const textOf = (part: CtxIdleItem[]) => idleText(toOf(part).map(nameOf), part, scan.idleAll, owner);
  for (const [room, all] of byRoom) {
    // 超长分条, 每条单独送, 一条或一个群失败不挡别的 (#1853)
    for (const items of idleChunks(all, MAX_TEXT_LENGTH, textOf)) {
      const to = toOf(items);
      const names = to.map(nameOf);
      const text = textOf(items);
      const out = await aop.run(core, "ctx.idle.alert", { uid, room, to, items, text }, alertCore(core)).catch((e: unknown) => ({ sent: false, seq: 0, err: String((e as Error)?.message ?? e) }));
      if (out.sent) {
        round.sent.push({ room, seq: out.seq ?? 0, to: names, keys: items.map((i) => i.key) } satisfies CtxIdleSent);
        for (const i of items) ok.add(i.key);
        continue;
      }
      const err = "err" in out ? out.err : `没送出 (${text.length} 字)`;
      console.error(`对账提醒没送出: 群 ${room}, ${err}`);
      round.skipped.push(...items.map((i) => ({ key: i.key, room, ...(i.topic ? { topic: i.topic } : {}), why: "failed" as const, err })));
    }
  }
  // 只把送成的记成已提醒, 没送出的下一轮再试 (#1853)
  const kept = Object.fromEntries(Object.entries(sent).filter(([k]) => !dueKeys.has(k) || ok.has(k)));
  // 记录有变就写回 (#2299): 卡点消失时清掉它的键也要落盘, 否则再出现会被旧记录挡住
  const next = opt.force ? { ...before, ...kept } : kept;
  if (due.length || !sameKeys(before, next)) await storage.put(KEY_SENT, next);
  const log = (await storage.get<CtxIdleRound[]>(IDLE_LOG_KEY)) ?? [];
  await storage.put(IDLE_LOG_KEY, idleLogNext(round, log)); // 轮数与字节双上限, 防超单值上限 (idleLogNext)
  return round;
}

/** cron 调: 跑一轮, 返回送了几个群。 */
export async function idleWatch(core: Core, storage: DurableObjectStorage, now = Date.now()): Promise<number> {
  return (await idleRound(core, storage, now)).sent.length;
}
