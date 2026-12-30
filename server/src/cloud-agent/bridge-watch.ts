import { CLOUD_AGENT_HOOK_EVENT, CLOUD_AGENT_MESSAGE_LIMIT, CTX_BRIDGE_IDLE_MS, CTX_BRIDGE_PUSH_QUIET_MS, CTX_BRIDGE_QUIET_MS, CTX_BRIDGE_START_MS, CTX_BRIDGE_TIMEOUT_MS, CTX_OP_UNACKED_MS, BRIDGE_REASON, TURN_UNSURE_CAP_MS, cloudAgentBusy, gatewayRunAt, type GatewayRun, type CloudMedia, type CloudMessage, type MsgCardPart, type TurnSettleCause } from "@hx-aioa/protocol";
import type { Bridge } from "../ctx/store";
import { claimFiles } from "../files/store";
import { bridgeWatch, replyMention } from "../ctx/grant-points";
import { opUnacked } from "../ctx/op-state";
import { bridgeUnsure, syncBridge } from "../ctx/bridge-sync";
import { swapUnstarted } from "../ctx/auto-swap";
import { bridgeLost, bridgeRebuild, type TurnLost } from "./turn-rebuild";
import type { Core } from "../core";
import { whoOfUid } from "../sql-meter-who";
import { meterAsGrant } from "./bridge-runs";
import type { PluginContext } from "../plugins/sdk/types";
import { fillMedia, keepTurnMedia } from "./media";
import { TURN_UNREACH, appendReplies, coldGone, watchHeard, watchMissed } from "./bridge-seg";
import { turnSegs } from "../ctx/turn-seg";
import { listId, liveOf, mediaKey, repliesAfter, stillRunning, turnParts, turnReplies } from "./render";
import { PREFIX, type CloudAgentService } from "./service";
import { WAKE_GRID_MS, WatchStore, alignWake, rearm, stepOf } from "./watch";
import { stable } from "../schema-ver";

// 盯梢闹钟是软定时 (#1367): 盯梢行, 游标, 排程都只在内存, 回收后从开着的回合 (ctx_bridge) 与网关会话重建
export const TIMER_BRIDGE = "cloud-agent:bridge";
// 旧网关只在首条回复落定时回调一次, 后续回复只能取: 固定 60 秒一次, 30 分钟没新回复约查 30 次
export const BRIDGE_POLL_MS = 60_000;
const STEPS_S = [BRIDGE_POLL_MS / 1000] as const;
// 逐条回调的网关 (回调带 final 字段, #756): 每条回复回调到就立即取, 定时只兜底投递丢了的情况
export const BRIDGE_PUSH_POLL_MS = 5 * 60_000;
const PUSH_STEPS_S = [BRIDGE_PUSH_POLL_MS / 1000] as const;
const stepsOf = (w: { push?: boolean }) => (w.push ? PUSH_STEPS_S : STEPS_S);
// 首段带着待存的附件时第一次很快就取, 回合卡上的占位尽快换成图
const MEDIA_SOON_MS = 1000;
// 附件暂时取不到 (上游还在生成时回 404, 超时): 占位留着 "正在取", 按这个节奏再取, 从第一次取算起 10 分钟还取不到才写没取到
const MEDIA_STEPS_S = [5, 10, 20, 30, 60] as const;
export const MEDIA_GIVE_UP_MS = 10 * 60_000;
// 回调前不轮询 (#790): 只在客户端自己翻超时前 (网关 30 分钟的 interrupted 之后) 醒一次问网关会话, 还在跑就再等一个时限 (最多 6 小时), 不在跑到时限后把回合卡写出错
const ASK_LEAD_MS = 30_000;
const PRE_ASK_MS = CTX_BRIDGE_TIMEOUT_MS - ASK_LEAD_MS;
// 交给 VPS 盯 (#1407): hxoad 盯到逐条回调网关的最长安静为止 (它的上限 6 小时), CF 只留每 31 分钟一次的兜底
const VPS_UNTIL_MS = Math.min(CTX_BRIDGE_PUSH_QUIET_MS, 6 * 60 * 60_000);

// 一回合的盯梢 (#681 方案 A): mid 是那次转发的网关消息 id (对上 ctx_bridge), cur 是上次发回群的那条回复 (游标, 重启后从它续), seen 是最近一条新回复的时间, media 是还没存成群文件的附件 (since 第一次取的时间);
// next 是 poll (下次取会话) 与 mediaAt (下次再取附件) 里早的那个; done 是回复已盯完, 只等附件取完再定稿
// pre (#712): 转发后等回调, 不取任何东西; doing 是上次写上去的动态 (取回复时从还在生成的消息推)
// ack (#1055): 订了运行事件的网关, 到这个时刻还没 run.started / run.failed / 回复就推 unacked (多醒一次); acked 是 run.started 已推过 delivered
// start (#1266): 开工确认截止, 到点还没听到网关回音就问一次会话, 上游不在跑判失败; 听到 run.started 或问到在跑就去掉
// cold (#1367): 回收后从 ctx_bridge 推出来的盯梢行, 游标还不知道: 下一轮取会话时按本回合已写完的回复重画卡并定游标
// vps (#1407): 接手盯会话的 hxoad 连接, 有变化才回调叫醒; vpsUntil 是 CF 自己的兜底取一次的时刻 (hxoad 最后一次回音后 31 分钟, #1974); 回收后推出的冷行第一轮重建后再交一次 (#1974), 没人接回到轮询
// kick (#1974 计量): CF 自己盯的行被回调叫醒 (next = 此刻), 只用来给这次闹钟记原因
type PendingMedia = CloudMedia & { since?: number };
export type BridgeWatch = { id: string; next: number; uid: string; gid?: string; gateway: string; mid: string; agentId: string; accountId?: string; projectId?: string; cur: string; seen: number; tries: number; errors: number; media?: PendingMedia[]; mediaAt?: number; mediaTries?: number; poll?: number; done?: boolean; pre?: boolean; doing?: string; push?: boolean; final?: boolean; ack?: number; acked?: boolean; start?: number; cold?: boolean; vps?: string; vpsUntil?: number; recheck?: boolean; kick?: boolean; failAt?: number; unsure?: number; stop?: string; cause?: TurnSettleCause };
export type BridgeWatchInput = Omit<BridgeWatch, "id" | "next" | "tries" | "errors" | "pre" | "doing" | "ack" | "acked" | "start" | "cold" | "vps" | "vpsUntil" | "recheck" | "kick" | "failAt" | "unsure" | "stop">;
// 会话里这条之后已有写完的回复, 回调却没来 (#25885 追问被网关并进前一件的回合, 回调记在前一条上): 按迟到的回调把回复接回群里并开始盯梢; 接上返回 true
export type BridgeLate = (w: BridgeWatch) => Promise<boolean>;
// 回收后推盯梢行要的发送信息: 归哪个账号, 哪个网关 Agent, 会话在哪; push 是这条接入逐条回调 (推断: 订了运行事件的新网关)
export type BridgeOrigin = Pick<BridgeWatch, "uid" | "agentId" | "accountId" | "projectId" | "push">;
export type BridgePreInput = Pick<BridgeWatch, "uid" | "gateway" | "mid" | "agentId" | "accountId" | "projectId"> & { runEvents?: boolean };
// workspace (#25885): 截止核对网关侧栏忙闲; 测试替身可以不给
type Svc = Pick<CloudAgentService, "messages" | "direct" | "fetch" | "hookSecrets"> & Partial<Pick<CloudAgentService, "workspace" | "projects">>;
const wsOf = (svc: Svc): Partial<Pick<Svc, "workspace" | "projects">> => ({ ...(svc.workspace ? { workspace: (id: string) => svc.workspace!(id) } : {}), ...(svc.projects ? { projects: (id: string, acc: string) => svc.projects!(id, acc) } : {}) });
// 这次已拿到的会话 (#1427 hxoad 回调带来的): 本回合这一步取会话都用它, 不出网; 其余照原样
const withList = (svc: Svc, list: CloudMessage[]): Svc => ({ messages: async () => list, direct: (id) => svc.direct(id), fetch: (...a) => svc.fetch(...a), hookSecrets: (id, now) => svc.hookSecrets(id, now), ...wsOf(svc) });

const idOf = (gateway: string, mid: string) => `${gateway}:${mid}`;
// 还有别的回合在盯时取会话的时刻对齐到 60 秒刻度 (DO 时长): 几个回合共用一次唤醒并同时取; 只有一个回合时对齐省不了什么, 照原节奏
const gridded = (store: WatchStore<BridgeWatch>, id: string, t: number, now: number) => (store.list().some((x) => x.id !== id) ? alignWake(t, now) : t);

/** 交给账号在线的 VPS 盯会话 (#1407, 切点 cloud-agent.bridge.watch): 返回接手的连接; 没人接或出错留在 CF 轮询。 */
async function handOff(svc: Svc, core: Core, w: BridgeWatch, now: number): Promise<string | undefined> {
  try {
    const [d, h] = await Promise.all([svc.direct(w.gateway), svc.hookSecrets(w.gateway, now)]);
    if (!h?.url || !h.secrets[0]) return undefined;
    const enc = encodeURIComponent;
    const scope = w.accountId && w.projectId ? { accountId: w.accountId, projectId: w.projectId } : null;
    const path = scope ? `/accounts/${enc(scope.accountId)}/projects/${enc(scope.projectId)}` : `/bots/${enc(w.agentId)}`;
    const body = { type: CLOUD_AGENT_HOOK_EVENT, replyTo: w.mid, botId: w.agentId, ...scope, status: "done", final: false };
    const out = await bridgeWatch(core, { uid: w.uid, id: w.id, url: `${d.base}${PREFIX}${path}/messages?limit=${CLOUD_AGENT_MESSAGE_LIMIT}`, token: d.token, until: now + VPS_UNTIL_MS, hook: { url: h.url, id: h.hookId, secret: h.secrets[0] }, body });
    return out.by;
  } catch (e) {
    console.warn("桥接盯梢交给 VPS 失败, 留在轮询:", e);
    return undefined;
  }
}

/** 回调首段发回后登记: 一回合一行 (同一次转发再登记覆盖, 转发时登记的 pre 行升成盯梢), 只在登记, 发回新回复, 退避, 结束时写; 给了 svc 且还没盯完时先试着交给 VPS (#1407)。 */
export async function watchBridge(store: WatchStore<BridgeWatch>, ctx: PluginContext, w: BridgeWatchInput, now = Date.now(), svc?: Svc): Promise<void> {
  const id = idOf(w.gateway, w.mid);
  const prev = store.list().find((x) => x.id === id);
  const doing = prev?.doing;
  const gid = w.gid ?? prev?.gid;
  // 逐条回调的网关第一次 2 分钟就取: final 丢了时上游不在跑就能落定, 不等 5 分钟兜底; 取会话的时刻按 gridded 对齐, 附件照原节奏
  const soon = w.media?.length ? now + MEDIA_SOON_MS : gridded(store, id, now + (w.push ? CTX_BRIDGE_IDLE_MS : stepOf(0, stepsOf(w))), now);
  const poll = w.done ? undefined : soon;
  const row: BridgeWatch = { ...w, id, poll, next: soon, tries: 0, errors: 0, ...(doing ? { doing } : {}), ...(gid ? { gid } : {}) };
  store.put(row);
  if (svc && !w.done) await handTo(svc, store, ctx.core() as Core, id, now, soon);
  await rearm(store, ctx, TIMER_BRIDGE);
}

/** 交给 hxoad 盯 (#1407), 接上就只留兜底时刻 (附件照原节奏, mediaAt 没定时用 soon); 没人接或这期间已盯完不动。 */
async function handTo(svc: Svc, store: WatchStore<BridgeWatch>, core: Core, id: string, now: number, soon: number): Promise<void> {
  const row = store.list().find((x) => x.id === id);
  if (!row || row.done || row.pre) return;
  const by = await handOff(svc, core, row, now);
  const cur = store.list().find((x) => x.id === id);
  if (!by || !cur || cur.done) return;
  const vpsUntil = now + CTX_BRIDGE_TIMEOUT_MS;
  const media = !!cur.media?.length;
  store.put({ ...cur, vps: by, vpsUntil, poll: vpsUntil, ...(media ? { mediaAt: cur.mediaAt ?? soon } : {}), next: media ? Math.min(cur.mediaAt ?? soon, vpsUntil) : vpsUntil });
}

/** hxoad 还盯着这一回合吗 (#1407): 回调的回应据此带 watching。 */
export const bridgeWatching = (store: WatchStore<BridgeWatch>, gateway: string, mid: string): boolean => store.list().some((x) => x.id === idOf(gateway, mid) && !x.pre);

/**
 * 首条之后的回调 (#756): 叫醒这一回合的盯梢马上取会话接上卡, final 时取完就停; 没在盯 (pre 或已停) 返回 false。
 * hxoad 盯着的 (#1407) 当场取一轮; hxoad 自己的回调 (有变化 / 安静) 说明它还在盯, 兜底顺延到此刻后 31 分钟 (#1974), 网关的回调不挪兜底;
 * via 是 hxoad 的不算网关逐条回调; lost 是 hxoad 不盯了, 回到轮询马上取。
 * list 是回调带来的会话 (#1427): 当场这一轮就用它, 不再出网取; 冷行 (回收后还没重建) 也当场用它重建 (#23111)。
 */
// stop (#2403): 上游以 interrupted / error 收尾 (BotArk #111 游标丢失, 连续取不到) 的原因, 盯梢取完剩下的按中断落定, 不当已完成
export async function nudgeBridge(store: WatchStore<BridgeWatch>, ctx: PluginContext, gateway: string, mid: string, final: boolean, now = Date.now(), opt: { svc?: Svc; via?: string; lost?: boolean; list?: CloudMessage[]; stop?: string } = {}): Promise<boolean> {
  const was = store.list().find((x) => x.id === idOf(gateway, mid));
  if (!was || was.pre) return false;
  const { vps: _v, vpsUntil: _u, ...polled } = was;
  const alive = opt.via === "hxoad" && !opt.lost && !!was.vps;
  const w = opt.lost ? polled : alive ? { ...was, vpsUntil: now + CTX_BRIDGE_TIMEOUT_MS } : was;
  const row: BridgeWatch = { ...w, ...(opt.via === "hxoad" ? {} : { push: true }), ...(final ? { final: true, ...(opt.stop ? { stop: opt.stop } : {}) } : {}), tries: 0, ...(w.done ? {} : { poll: now }) };
  // 冷行碰上 hxoad 带来的会话 (#23111): 当场用它重建并重交, 不另起一次闹钟去取
  if ((row.vps || (row.cold && opt.list)) && opt.svc) await stepBridge(opt.list ? withList(opt.svc, opt.list) : opt.svc, store, ctx.core() as Core, row, now);
  else store.put({ ...row, next: w.done ? w.next : now, ...(w.done ? {} : { kick: true }) });
  await rearm(store, ctx, TIMER_BRIDGE);
  return true;
}

/** 网关会话里 mid 那次转发之后还在生成的那条在做什么 (#790): 非空就是上游还在跑; 认不出那次转发或没在跑为空。 */
export function sessionLive(list: CloudMessage[], mid: string): string {
  const id = listId(list, mid);
  return id ? liveOf(list, id) : "";
}

/** 网关会话里 mid 那次转发之后 (到下一条用户消息为止) 有没有写完的回复 (#25885): 有就是上游其实开过工, 只是回调没对上这一条。 */
export function sessionReplied(list: CloudMessage[], mid: string): boolean {
  const id = listId(list, mid);
  if (!id) return false;
  const sorted = [...list].sort((a, b) => a.createdAt - b.createdAt);
  for (const m of sorted.slice(sorted.findIndex((x) => x.id === id) + 1)) {
    if (m.role === "user") return false;
    if (!stillRunning(m) && m.text.trim()) return true;
  }
  return false;
}

/**
 * 截止时上游的实况 (#25885): 会话里这条之后还在生成的那条在做什么; 没有时再看网关是不是还忙着前一件 (同会话更早的回复还在生成, 或网关侧栏说这个 Agent 在忙),
 * 是就算排在后面 (queued, 写 BRIDGE_REASON.queued); 都不是或问不到 live 为空。会话里这条之后已有写完的回复时 replied (先于在跑判断)。只在截止那一刻问, 不轮询。
 */
export async function upstreamNow(svc: Svc, w: Pick<BridgeWatch, "gateway" | "agentId" | "mid">, scope: Parameters<Svc["messages"]>[2]): Promise<{ live: string; queued: boolean; replied?: boolean }> {
  const list = await svc.messages(w.gateway, w.agentId, scope).catch(() => null);
  // 已有写完的回复 (同一份会话, 不多取): 交给调用方按迟到的回调接回群里
  if (list && sessionReplied(list, w.mid)) return { live: "", queued: false, replied: true };
  const live = list ? sessionLive(list, w.mid) : "";
  if (live) return { live, queued: false };
  if (list?.some((m) => m.role !== "user" && stillRunning(m))) return { live: BRIDGE_REASON.queued, queued: true };
  const a = await svc.workspace?.(w.gateway).then((ws) => ws.agents.find((x) => x.id === w.agentId), () => undefined);
  if (!a || !cloudAgentBusy(a)) return { live: "", queued: false };
  return { live: a.activity ? `${BRIDGE_REASON.queued} (网关: ${a.activity})` : BRIDGE_REASON.queued, queued: true };
}

/**
 * 网关说这一回合的会话忙闲 (#2314 #2403): 消息里没有进行中的块不等于上游停了 (Hark 回一句过渡话后等测试, 跑子任务时会话仍是 working, BotArk 也按它才投 final);
 * 问不到, 报状态的网关瞬时缺它或没给状态是 unknown, 不当成 idle; 不报状态的 (整表无 status, loai_* 别名, Loai 网关会话没带 status) 是 none, 安静满 2 分钟落定。判据见 gatewayRunAt。
 */
const gatewayRun = async (svc: Svc, w: Pick<BridgeWatch, "gateway" | "accountId" | "projectId">): Promise<GatewayRun> => (await gatewayRunAt(svc, w.gateway, w.accountId, w.projectId)).run;
const dropStop = ({ final: _f, stop: _s, ...w }: BridgeWatch): BridgeWatch => w;
// 问不清忙闲时重查的退避 (秒), 到 TURN_UNSURE_CAP_MS 兜底为止
const UNSURE_STEPS_S = [60, 120, 300] as const;

/** 桥接转发发出后登记: 回调是推来的, 这里不轮询, 只在等回调的时限前醒一次问网关会话 (还在跑就续等, 否则到时限把回合卡写出错); 不是桥接的发送到点就丢掉。 */
export async function preWatchBridge(store: WatchStore<BridgeWatch>, ctx: PluginContext, input: BridgePreInput, now = Date.now()): Promise<void> {
  const { runEvents, ...w } = input;
  const id = idOf(w.gateway, w.mid);
  // 回收后从库里推出来的 pre 行让给这次登记 (它带着运行事件的 90 秒提醒)
  if (store.list().some((x) => x.id === id && !x.pre)) return;
  const ack = runEvents ? now + CTX_OP_UNACKED_MS : undefined;
  const start = now + CTX_BRIDGE_START_MS;
  store.put({ ...w, id, cur: "", seen: now, tries: 0, errors: 0, pre: true, ...(ack ? { ack } : {}), start, next: ack ?? start });
  await rearm(store, ctx, TIMER_BRIDGE);
}

const preOf = (store: WatchStore<BridgeWatch>, gateway: string, mid: string) => store.list().find((x) => x.id === idOf(gateway, mid) && x.pre);

/** run.started 推过 delivered 了吗 (#1055): 首条回复回调据此不再推。 */
export const preAcked = (store: WatchStore<BridgeWatch>, gateway: string, mid: string): boolean => !!preOf(store, gateway, mid)?.acked;

/** 网关有了回音 (#1055 run.started): 撤掉 unacked 那次唤醒回到等回调的时限; acked 时记下已推 delivered, doing 是写上卡的动态 (盯梢接手后据此换掉); 没有 pre 行返回 false。 */
export async function preHeard(store: WatchStore<BridgeWatch>, ctx: PluginContext, gateway: string, mid: string, opt: { acked: boolean; doing?: string }): Promise<boolean> {
  const w = preOf(store, gateway, mid);
  if (!w) return false;
  const { ack, start: _start, ...rest } = w;
  store.put({ ...rest, ...(opt.acked ? { acked: true } : {}), ...(opt.doing ? { doing: opt.doing } : {}), next: ack || _start ? w.seen + PRE_ASK_MS : w.next });
  await rearm(store, ctx, TIMER_BRIDGE);
  return true;
}

/** 回合已由 run.failed 落定 (#1055): 丢掉这一回合的盯梢行, 不再为它醒。 */
export async function dropBridge(store: WatchStore<BridgeWatch>, ctx: PluginContext, gateway: string, mid: string): Promise<void> {
  if (store.remove(idOf(gateway, mid))) await rearm(store, ctx, TIMER_BRIDGE);
}

/**
 * 闹钟到点: 先把待存的附件存成群文件换掉回合卡上的占位 (暂时取不到的留着占位退避再取, 10 分钟取不到才写没取到),
 * 再逐条取会话, 游标之后写完的回复经 ctx.bridgeMore 按顺序接上回合卡 (#687, 每接一条先记游标, 不重复), 还在生成的那条推成动态经 ctx.bridgeDoing 写上 (#712);
 * 碰到下一条用户消息, 30 分钟没新回复 (逐条回调的网关等它的 final, 上游不在跑时安静 2 分钟, 在跑时 6 小时) 或游标对不上就不再取会话, 附件都有结果后停 (ctx.bridgeEnd); 回合已不在盯梢 (令牌结束) 或连续取不到立即停, 否则退避。pre 行回合落定或超时就停。
 */
export async function fireBridge(svcOf: (uid: string) => Svc, store: WatchStore<BridgeWatch>, ctx: PluginContext, now = Date.now(), late?: BridgeLate): Promise<void> {
  const core = ctx.core() as Core;
  // 到期的回合在同一次唤醒里逐条走 (计量按条归属, #1639); 同一会话这次只取一次
  const svcs = new Map<string, Svc>();
  const svcFor = (uid: string) => svcs.get(uid) ?? (svcs.set(uid, sharedList(svcOf(uid))), svcs.get(uid)!);
  const due = store.list().filter((x) => x.next <= now || (!x.pre && x.next <= now + WAKE_GRID_MS));
  if (due[0]) core.meter?.relabel(`alarm ${TIMER_BRIDGE} · ${wakeWhy(due[0], now)}`);
  // 60 秒内到期的盯梢行 (取会话, 兜底, 附件) 这次一起走, 按它自己的到期时刻判, 省下一次唤醒 (#1974); 等回调的 pre 行有可见截止, 不提前
  for (const { kick: _k, ...w } of due) await stepBridge(svcFor(w.uid), store, core, w, Math.max(now, w.next), late);
  await rearm(store, ctx, TIMER_BRIDGE);
}

/** 这次闹钟为哪一行醒 (#1974 计量后缀): 等回调的四种截止, 冷行重建, 被回调叫醒, 附件补取, hxoad 在盯的兜底, CF 自己取会话。 */
export function wakeWhy(w: BridgeWatch, now: number): string {
  if (w.pre) return w.recheck ? "复核" : w.ack && w.ack <= now ? "未开始" : w.start && w.start <= now && !w.acked ? "开工确认" : "截止前问";
  if (w.cold) return "冷行";
  if (w.kick) return "叫醒";
  if (w.media?.length && w.mediaAt !== undefined && w.mediaAt < (w.done ? Infinity : (w.poll ?? w.next))) return "附件";
  return w.vps ? "兜底" : "轮询";
}

/** 一次唤醒里同一会话的消息只取一次 (几个回合在同一对话里时)。 */
function sharedList(svc: Svc): Svc {
  const got = new Map<string, Promise<CloudMessage[]>>();
  const messages: Svc["messages"] = (id, agentId, scope = {}, limit) => {
    const k = JSON.stringify([id, agentId, scope.accountId ?? "", scope.projectId ?? "", limit ?? 0]);
    if (!got.has(k)) got.set(k, svc.messages(id, agentId, scope, limit));
    return got.get(k)!;
  };
  return { messages, direct: (id) => svc.direct(id), fetch: (...a) => svc.fetch(...a), hookSecrets: (id, now) => svc.hookSecrets(id, now), ...wsOf(svc) };
}

/** 一行盯梢走一步 (闹钟到点, 或 hxoad 盯着的回合被回调叫醒); 不重设闹钟。存下的附件建行时预记引用, 接上卡时认领 (#1884)。 */
const stepBridge = (svc: Svc, store: WatchStore<BridgeWatch>, core: Core, w: BridgeWatch, now: number, late?: BridgeLate): Promise<void> => claimFiles(core.files, () => stepTurn(svc, store, core, w, now, late));

/** 这一轮能不能落定, 能就给落定原因 (#2422): 判据与先后同原来的五条, 只把是哪一条记下来; 问不清安静到顶不在这里 (按出错落定, 卡上写原因)。 */
function settleCause(r: { user?: boolean; lost?: boolean }, fin: boolean, idle: boolean, quiet: TurnSettleCause | undefined): TurnSettleCause | undefined {
  return r.user ? "user" : r.lost ? "lost" : fin ? "final" : idle ? "idle2m" : quiet;
}

async function stepTurn(svc: Svc, store: WatchStore<BridgeWatch>, core: Core, w: BridgeWatch, now: number, late?: BridgeLate): Promise<void> {
  // 计量 (#1639): 一次闹钟逐条走, 这一条的读写归它的令牌; 还没对上令牌 (等回调的 pre 行) 归接入所属账号
  if (w.gid) meterAsGrant(core, w.gid);
  else core.meter?.as(whoOfUid(w.uid, core.users.ownerId()));
  const scope = w.accountId && w.projectId ? { accountId: w.accountId, projectId: w.projectId } : {};
  // why.reason 没给 (#2403 中断类) 时派活状态写原因原文, 也不自动换人 (中途断了换不换人待主人定)
  // cause (#2422): 落定原因, 一路带到回合卡卡头与回执
  const end = async (state: "done" | "error" = "done", why?: { reason?: "timeout" | "unstarted"; text: string }, cause?: TurnSettleCause) => {
    store.remove(w.id);
    if (state === "done") await rebuildLost(svc, core, w, scope).catch((e: unknown) => console.warn("回合卡重建失败:", e));
    const row = why ? core.ctx.store.bridgeByMid(w.gateway, w.mid) : null, g = row && !why?.reason ? core.ctx.store.grant(row.gid) : null;
    // 中途断了 (#2403): 卡上先写一行原因再定稿, 人看卡就知道不是做完了
    if (row && g) await replyMention(core, { grant: g, channel: row.room, seq: row.seq, ok: true, step: { op: "append", parts: [{ type: "note", tone: "danger", text: why!.text }] } }).catch((e: unknown) => console.warn("回合卡写中断原因出错:", e));
    await core.ctx.bridgeEnd(w.gateway, w.mid, state, why && (why.reason ? { reason: why.reason } : { detail: why.text }), why?.text, cause);
    // 没开工 / 开工后没动静 (#1853): 落定后马上自动换人, 换没换成写进转发记录原因与群里一行
    if (row && why?.reason) await swapUnstarted(core, row, why.text);
  };
  let cur = w;
  let pending: PendingMedia[] = w.media ?? [];
  // 会话里已有写完的回复 (#25885): 按迟到的回调接回群里; 接上后盯梢行已升成盯梢 (同 id), 还剩 pre 行就收掉
  const caught = async (): Promise<boolean> => {
    if (!late || !(await late(w))) return false;
    if (store.list().some((x) => x.id === w.id && x.pre)) store.remove(w.id);
    return true;
  };
  try {
    if (w.pre && w.recheck) {
      // 存量复核 (#25885): 部署前判没开工的旧行, 在已有的唤醒里核一次会话; 有写完的回复接回群里, 还在跑或排着按工作中续等, 都没有照旧是没开工 (不硬清)
      const up = await upstreamNow(svc, w, scope);
      if (up.replied && (await caught())) return;
      const { recheck: _r, start: _s, ...rest } = w;
      if (up.live && (await core.ctx.bridgeAlive(w.gateway, w.mid, up.live, now))) store.put({ ...rest, ...(up.queued ? {} : { acked: true }), seen: now, next: now + PRE_ASK_MS });
      else store.remove(w.id);
      return;
    }
    if (w.pre) {
      // 回调已到 (盯梢接手前的空隙) 或失败: 只丢 pre 行; 转发记录还开着却过了时限: 回合卡写出错
      if (!core.ctx.bridgeOpen(w.gateway, w.mid, now)) {
        // 过了时限: 开过工的写 "开工后没动静", 没听到回音的写 "没开工" (#1266, 原因进转发记录与回执)
        if (core.ctx.bridgeStale(w.gateway, w.mid, now)) await end("error", w.acked ? { reason: "timeout", text: BRIDGE_REASON.stalled } : { reason: "unstarted", text: BRIDGE_REASON.unstarted });
        // 桥接叠层没拉到 (#1648, VPS 不通): 这行可能其实已落定, 不判出错; 再拉一次, 拉不到过一个时限再看
        else if (bridgeUnsure(core.ctx.store)) {
          await syncBridge(core);
          store.put({ ...w, next: bridgeUnsure(core.ctx.store) ? now + CTX_BRIDGE_TIMEOUT_MS : now });
        } else store.remove(w.id);
      } else if (w.ack && w.ack <= now) {
        // 订了运行事件的网关收下 90 秒还没开始 (#1055): 推 unacked (非终态), 等开工确认截止
        opUnacked(core.ctx, w.gateway, w.mid, now);
        const { ack: _ack, ...rest } = w;
        store.put({ ...rest, next: w.start ?? w.seen + PRE_ASK_MS });
      } else if (w.start && w.start <= now && !w.acked) {
        // 开工确认 (#1266): 截止时问一次网关, 上游在跑就按开工续等, 还忙着前一件就按排队续等 (#25885, 仍算没开工), 都不是或问不到才判没开工
        const up = await upstreamNow(svc, w, scope);
        if (up.replied && (await caught())) return;
        if (up.live && (await core.ctx.bridgeAlive(w.gateway, w.mid, up.live, now))) {
          const { start: _s, ...rest } = w;
          store.put({ ...rest, ...(up.queued ? {} : { acked: true }), next: now + PRE_ASK_MS });
        } else await end("error", { reason: "unstarted", text: BRIDGE_REASON.unstarted });
      } else {
        // 截止前问一次网关会话 (#790): 还在跑就续一个时限, 不说超时离线; 已有写完的回复按迟到的回调接回群里 (#25885); 不在跑或问不到, 过了截止再醒来写出错
        const up = now - w.seen < CTX_BRIDGE_PUSH_QUIET_MS ? await upstreamNow(svc, w, scope) : { live: "", queued: false };
        if ("replied" in up && up.replied && (await caught())) return;
        const live = up.live;
        const alive = !!live && (await core.ctx.bridgeAlive(w.gateway, w.mid, live, now));
        store.put({ ...w, next: now + (alive ? PRE_ASK_MS : ASK_LEAD_MS + 1000) });
      }
      return;
    } else if (!core.ctx.bridgeLive(w.gateway, w.mid)) {
      await end("done", undefined, "lost");
      return;
    }
    let doing = "";
    const pollDue = !w.done && (w.poll ?? w.next) <= now;
    const mediaDue = pending.length > 0 && (w.mediaAt ?? w.next) <= now;
    let mediaTries = w.mediaTries ?? 0;
    let mediaAt = w.mediaAt;
    let gone = false;
    if (mediaDue) {
      const left: PendingMedia[] = [];
      for (const k of await keepTurnMedia(svc, core, w.gateway, w.mid, pending)) {
        const m = pending.find((x) => mediaKey(x) === k.id)!;
        const since = m.since ?? now;
        if (k.retry && now - since < MEDIA_GIVE_UP_MS) left.push({ ...m, since });
        else if (!(await core.ctx.bridgeMore(w.gateway, w.mid, { op: "media", id: k.id, ...(k.file ? { file: k.file } : {}) }))) gone = true;
      }
      pending = left;
      mediaTries += 1;
      mediaAt = undefined;
      cur = { ...cur, media: pending };
      store.put(cur);
    }
    let done = !!w.done;
    let cause = w.cause;
    let tries = w.tries;
    let soonAt: number | undefined;
    let unsure = w.unsure ?? 0;
    if (pollDue && !gone) {
      const list = await svc.messages(w.gateway, w.agentId, scope);
      if (w.cold) {
        const { cold: _c, ...warm } = cur;
        const got = await resumeCold(svc, core, w, list, now);
        for (const m of got.pending) if (!pending.some((x) => mediaKey(x) === mediaKey(m))) pending.push(m);
        cur = { ...warm, cur: got.cur, seen: got.seen, media: pending };
      }
      const r = repliesAfter(list, cur.cur);
      // 接上卡才记游标 (#2350): 没接上抛错, 下一轮从上一条重接, 卡按上游消息 id 去重; 每接一段推 ctx_turn
      ({ cur, gone } = await appendReplies(svc, store, core, w, cur, pending, r.replies, now));
      // 逐条回调的网关不按 30 分钟静默停: 它还在跑就会再回调, 停了会把隔很久的回复丢掉 (#776); 不在跑时 final 丢了也不干等, 安静 2 分钟就落定
      const live = liveOf(list, cur.cur);
      const quiet = now - cur.seen >= CTX_BRIDGE_IDLE_MS;
      // 上游报中断收尾, 会话里却还在生成 (#2403 同 #790): 不按 final 落定, 撤掉标记接着盯
      if (cur.stop && live) cur = dropStop(cur);
      const fin = !!cur.final;
      // 安静满 2 分钟准备按 "不在跑" 落定前问一次网关 (#2314 #2403): idle 落定; working 照 5 分钟兜底等 final; unknown 退避重查, 安静过 TURN_UNSURE_CAP_MS 才落定; none (不报状态的网关, Loai 的 webhook 也永远 final:false) 同 idle, 回到 #2407 之前安静满 2 分钟按完成落定
      // 过渡纯文本 (#2403, stillRunning 只判单条消息写没写完, 不改): 接上新回复时 seen 刷成此刻, 安静窗口从它重算, 这 2 分钟内不问也不落定
      const ask = !!w.push && !live && quiet && !r.user && !r.lost && !fin;
      const gw = ask ? await gatewayRun(svc, w) : undefined;
      const idle = gw === "idle" || gw === "none";
      const unsureCap = gw === "unknown" && now - cur.seen >= TURN_UNSURE_CAP_MS;
      await watchHeard(core, w, live || gw === "working" ? true : idle ? false : undefined, now, gw === "unknown");
      if (unsureCap) cur = { ...cur, stop: BRIDGE_REASON.unsure };
      const why = settleCause(r, fin, idle, now - cur.seen >= (w.push ? CTX_BRIDGE_PUSH_QUIET_MS : CTX_BRIDGE_QUIET_MS) ? (w.push ? "quiet6h" : "quiet30m") : undefined);
      if (why || unsureCap) [done, cause] = [true, why];
      else doing ||= live;
      unsure = gw === "unknown" ? unsure + 1 : 0;
      if (gw === "unknown") {
        soonAt = Math.min(now + stepOf(unsure - 1, UNSURE_STEPS_S), cur.seen + TURN_UNSURE_CAP_MS);
      } else if (!!w.push && !live && !quiet) soonAt = cur.seen + CTX_BRIDGE_IDLE_MS;
      tries = r.replies.length ? 0 : w.tries + 1;
    }
    if (gone || (done && !pending.length)) {
      await (cur.stop ? end("error", { text: cur.stop }, cause) : end("done", undefined, cause));
      return;
    }
    if (!pollDue && !done) doing = w.doing ?? "";
    if (doing !== (w.doing ?? "") && (await core.ctx.bridgeDoing(w.gateway, w.mid, doing))) cur = { ...cur, doing };
    if (!pending.length) {
      mediaAt = undefined;
      mediaTries = 0;
    } else mediaAt ??= now + stepOf(mediaTries, MEDIA_STEPS_S);
    // hxoad 盯着的不按节奏取, 只留兜底时刻: 被叫醒取完不挪闹钟, 兜底到点还没盯完再续 31 分钟
    const vpsUntil = w.vps ? (w.vpsUntil! > now ? w.vpsUntil! : now + CTX_BRIDGE_TIMEOUT_MS) : undefined;
    const poll = done ? undefined : pollDue ? (vpsUntil ?? gridded(store, w.id, Math.min(now + stepOf(tries, stepsOf(w)), soonAt ?? Infinity), now)) : (w.poll ?? w.next);
    const next = Math.min(poll ?? Infinity, mediaAt ?? Infinity);
    const { failAt: _f, unsure: _u, ...ok } = cur;
    store.put({ ...ok, media: pending, tries, errors: 0, poll, mediaAt, mediaTries, done, next, ...(cause ? { cause } : {}), ...(vpsUntil ? { vpsUntil } : {}), ...(unsure ? { unsure } : {}) });
    // 冷行重建好游标后再交给 hxoad (#1974): 接上就同首条交接后一样只留兜底, 后续回调当场接; 没人接照旧轮询
    if (w.cold && !done) await handTo(svc, store, core, w.id, now, next);
  } catch (e) {
    // 已接上的段游标已写进盯梢行 (#2350), 从它续
    cur = store.list().find((x) => x.id === w.id) ?? cur;
    const errors = w.errors + 1;
    const failAt = w.failAt ?? now;
    // 连续取不到或接不上卡 (#2350): 标疑似掉线并按兜底节奏再取, 不静默停; 过了回合时限仍不行把回合写出错
    // 冷行碰上网关重启后已不在的别名会话 (#2403 二): 按 none 安静落定, 同 final 后取不到
    const miss = (await coldGone(svc, w, now)) ? "done" : await watchMissed(core, w, errors, failAt, now);
    if (miss === "end" || miss === "done") {
      console.warn(miss === "done" ? "桥接盯梢 final 后 (或别名会话已不在) 取不到, 落定:" : "桥接盯梢超过回合时限取不到, 回合写出错:", e);
      await (miss === "done" && !w.stop ? end("done", undefined, w.final ? "final" : "lost") : end("error", { text: miss === "done" ? w.stop! : BRIDGE_REASON.unreach }));
    } else {
      // final 已到只差取最后几条: 按 1 分钟重取, 不按 5 分钟退避让卡转半小时; 疑似掉线后按逐条回调的兜底节奏
      const at = w.vps && w.vpsUntil! > now ? w.vpsUntil! : gridded(store, w.id, now + (miss === "stale" ? BRIDGE_PUSH_POLL_MS : stepOf(w.tries + 1, w.final ? STEPS_S : stepsOf(w))), now);
      const poll = w.done ? undefined : at;
      store.put({ ...cur, media: pending, errors, failAt, tries: w.tries + 1, poll, next: Math.min(poll ?? at, pending.length ? (cur.mediaAt ?? at) : at), ...(miss === "stale" ? { doing: TURN_UNREACH } : {}) });
    }
  }
}

/** 本回合 (from 那次转发起到 mid 这次回调之后的下一条用户消息) 已写完的回复按顺序接成卡部件; 附件用卡上存好的, 没存的再存 (文件 id 按附件地址定死, 不重复存), 暂时取不到的留占位交回 pending。 */
async function turnRebuildParts(svc: Svc, core: Core, w: BridgeWatch, list: CloudMessage[], lost: TurnLost, now: number): Promise<{ parts: MsgCardPart[][]; ids: string[]; last?: CloudMessage; pending: PendingMedia[] }> {
  const all = turnReplies(list, listId(list, lost.from) || lost.from, listId(list, w.mid) || w.mid);
  const cut = all.findIndex(stillRunning);
  const replies = cut < 0 ? all : all.slice(0, cut);
  const parts: MsgCardPart[][] = [];
  const pending: PendingMedia[] = [];
  for (const m of replies) {
    const media = m.media ?? [];
    const known = media.flatMap((x) => (lost.files[mediaKey(x)] ? [{ id: mediaKey(x), file: lost.files[mediaKey(x)]! }] : []));
    const kept = await keepTurnMedia(svc, core, w.gateway, w.mid, media.filter((x) => !lost.files[mediaKey(x)]));
    for (const k of kept) if (k.retry) pending.push({ ...media.find((x) => mediaKey(x) === k.id)!, since: w.seen || now });
    parts.push(fillMedia(turnParts([m]), [...known, ...kept]));
  }
  return { parts, ids: replies.map((m) => m.id), ...(replies.length ? { last: replies.at(-1)! } : {}), pending };
}

/** 落定前 (#1350): 回合卡的中间版只在内存, 休眠丢了时按网关会话把这一回合的回复全部重新接上, 落定那一步写进库。 */
async function rebuildLost(svc: Svc, core: Core, w: BridgeWatch, scope: { accountId?: string; projectId?: string }): Promise<void> {
  const lost = await bridgeLost(core, w.gateway, w.mid);
  if (!lost) return;
  const got = await turnRebuildParts(svc, core, w, await svc.messages(w.gateway, w.agentId, scope), lost, Date.now());
  if (await bridgeRebuild(core, w.gateway, w.mid, got.parts, Date.now(), got.ids)) await rebuiltSegs(core, w, got);
}

/** 重建后按卡上的段号把本回合各段重推一遍 (#2350): 休眠期间没推出去的补上, 推过的下游按号去重。 */
const rebuiltSegs = (core: Core, w: BridgeWatch, got: { parts: MsgCardPart[][]; ids: string[] }) =>
  turnSegs(core, w.gateway, w.mid, got.ids.map((id, i) => ({ id, parts: got.parts[i]! }))).catch((e: unknown) => console.warn("回合段重推失败:", e));

/** 回收后第一轮 (#1367): 按会话把本回合已写完的回复重画上回合卡 (中间版只发实时帧, 不落库), 游标定在最后一条写完的回复, 之后只接新的, 不重复发段。 */
async function resumeCold(svc: Svc, core: Core, w: BridgeWatch, list: CloudMessage[], now: number): Promise<{ cur: string; seen: number; pending: PendingMedia[] }> {
  const lost = await bridgeLost(core, w.gateway, w.mid, true);
  const got = await turnRebuildParts(svc, core, w, list, lost ?? { from: w.mid, files: {} }, now);
  if (lost && got.parts.length && (await bridgeRebuild(core, w.gateway, w.mid, got.parts, now, got.ids))) await rebuiltSegs(core, w, got);
  // 最近一条回复的时间: 库里的最多 10 分钟落一次, 会话里那条的时间更准 (不晚于此刻)
  return { cur: got.last?.id ?? (listId(list, w.mid) || w.mid), seen: Math.max(w.seen, Math.min(got.last?.createdAt ?? 0, now)), pending: got.pending };
}

/**
 * 回收后按开着的回合推出盯梢行 (#1367): 等回调的推成 pre 行, 到点时刻同改前 (期限前 30 秒问一次会话, 开工确认截止还没过就带上);
 * 盯梢中的一回合 (同一 turn 的几行) 推成冷行, 马上取一轮重建游标。认不出发送 (不是本插件的接入) 的不推。recheck 是要复核一次的已判没开工旧行 (#25885)。
 */
export function bridgeSeed(rows: Bridge[], origin: (gateway: string, mid: string, gid: string) => BridgeOrigin | null, now = Date.now(), recheck: Bridge[] = []): BridgeWatch[] {
  const out = new Map<string, BridgeWatch>();
  // 存量复核 (#25885): 已判没开工的旧行推成一次性的 pre 行, 马上核一次会话 (见 stepBridge)
  for (const b of recheck) {
    const id = idOf(b.gateway, b.mid);
    const o = b.mid ? origin(b.gateway, b.mid, b.gid) : null;
    if (o) out.set(id, { ...o, id, gid: b.gid, gateway: b.gateway, mid: b.mid, cur: "", seen: Math.max(b.at, b.done), tries: 0, errors: 0, pre: true, recheck: true, next: now });
  }
  for (const b of rows) {
    if (!b.mid || (b.state !== "forwarded" && b.state !== "watching")) continue;
    const mid = b.state === "watching" ? b.turn || b.mid : b.mid;
    const id = idOf(b.gateway, mid);
    const o = origin(b.gateway, mid, b.gid);
    if (!o) continue;
    if (b.state === "watching") {
      const seen = Math.max(b.done, out.get(id)?.seen ?? 0);
      // 逐条回调的网关 (#23111): 回调 (hxoad 的带着会话) 会叫醒并就地重建, 冷行只留最近回音后 5 分钟的兜底, 不再每次冷唤醒都马上取
      const at = o.push ? Math.max(now, seen + BRIDGE_PUSH_POLL_MS) : now;
      out.set(id, { ...o, id, gid: b.gid, gateway: b.gateway, mid, cur: "", seen, tries: 0, errors: 0, cold: true, poll: at, next: at });
      continue;
    }
    const seen = Math.max(b.at, b.done);
    // 开工确认截止过了还在等回调, 说明那次确认问到在跑或已听到 run.started (否则已判没开工): 按已开工推, 超时原因同改前
    const start = b.at + CTX_BRIDGE_START_MS;
    const ask = start + BRIDGE_POLL_MS > now ? start : undefined;
    out.set(id, { ...o, id, gid: b.gid, gateway: b.gateway, mid, cur: "", seen, tries: 0, errors: 0, pre: true, ...(ask ? { start: ask } : { acked: true }), next: Math.min(ask ?? Infinity, seen + PRE_ASK_MS) });
  }
  return [...out.values()];
}

// 存量复核 (#25885): 部署前开工确认判的 "没开工" 里有追问被网关并进前一件回合的 (回复写完了, 回调记在前一条上), 那几行永远挂异常;
// 回收后第一次推盯梢行时把近一天的这类旧行交给 bridgeSeed 的 recheck, 在这次唤醒里各核一次会话, 每个存储只交一次 (ctx_mark)
const RECHECK_MARK = "unstarted_recheck_25885";
const RECHECK_WINDOW_MS = 24 * 60 * 60_000;

/** 要复核的已判没开工旧行; 交过一次 (或没有) 返回空。 */
export function unstartedRecheck(sql: SqlStorage, now = Date.now()): Bridge[] {
  if (stable(sql, "ctx_mark", "SELECT 1 FROM ctx_mark WHERE k = ?", RECHECK_MARK).length) return [];
  const rows = sql.exec<Bridge>("SELECT * FROM ctx_bridge WHERE state = 'failed' AND reason = ? AND at > ?", BRIDGE_REASON.unstarted, now - RECHECK_WINDOW_MS).toArray();
  sql.exec("INSERT INTO ctx_mark (k, v) VALUES (?, '1') ON CONFLICT (k) DO UPDATE SET v = excluded.v", RECHECK_MARK);
  return rows;
}
