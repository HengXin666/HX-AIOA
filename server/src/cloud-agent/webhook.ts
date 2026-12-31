import { BRIDGE_REASON, CA_REPLY_FRAME, CLOUD_AGENT_HOOK_EVENT, CLOUD_AGENT_HOOK_STALE_MS, CLOUD_AGENT_MAX_MESSAGE_LIMIT, type CaReplyFrame, CLOUD_AGENT_PLUGIN, CLOUD_AGENT_RUN_FAILED, CLOUD_AGENT_RUN_STARTED, type CloudMedia, type CloudMessage, type MsgCardPart } from "@hx-aioa/protocol";
import { hmac, safeEqual } from "../auth";
import type { Core } from "../core";
import { whoOfUid } from "../sql-meter-who";
import { ApiFail, json } from "../http";
import { replyArchive } from "../ctx/grant-points";
import { syncBridge } from "../ctx/bridge-sync";
import { turnSegs, type SegIn } from "../ctx/turn-seg";
import { quotaFailed } from "../ctx/quota-watch";
import { pluginOff } from "../plugins/sdk/gate";
import { bridgeWatching, nudgeBridge, preAcked, sessionLive, watchBridge, type BridgeWatch } from "./bridge-watch";
import { runEvent, sentFor } from "./hook-events";
import { listId, normalizerOf, turnParts, turnReplies, watchCursor } from "./render";
import type { CloudAgentHub } from "./plugin";
import type { RunRow } from "./run-hub";
import type { CloudAgentService, SentInput } from "./service";
import { followNext, syncRun } from "./watch";

const ID_HEADER = "X-Webhook-Id";
const TS_HEADER = "X-Webhook-Timestamp";
const SIG_HEADER = "X-Webhook-Signature";
const DELIVERY_HEADER = "X-Webhook-Delivery";
const SIG_PREFIX = "sha256=";
const MAX_SKEW_MS = 300_000;
const PREVIEW_MAX = 300;
const STOP_ERR_MAX = 200;
const NO_TEXT = "(没有内容)";

type HookBody = {
  id?: string;
  type?: string;
  createdAt?: number;
  botId?: string;
  accountId?: string;
  projectId?: string;
  messageId?: string;
  replyTo?: string;
  status?: string;
  error?: string | null;
  preview?: string;
  toolCalls?: number;
  // 逐条回调的网关才带 (#756): false 是一条回复写完, true 是这一回合结束 (不再有回复)
  final?: boolean;
  // hxoad 盯会话的回调 (#1407): via 是 "hxoad"; watch 是 "lost" 时它取不到了, 不再盯
  via?: string;
  watch?: string;
  // hxoad 回调带上它这次取到的那页会话原文 (#1427), 与 BotArk messages 接口同形
  messages?: unknown;
};
type Obj = Record<string, unknown>;

// 投递去重只在内存 (#1360, 原表 cloud_agent_delivery 每次回调 2 行写): 同一实例里处理中的再投回 409 让网关退避再投, 处理完的直接 200;
// DO 回收后内存没了, 同一投递再来就再处理一遍, 由处理本身幂等兜住 (桥接看 ctx_bridge 状态, 非桥接看发送行状态, 归档按回复 id 记一次)
const DELIVERY_MAX = 2048;
const deliveries = new Map<string, { done: boolean; at: number }>();

function claimDelivery(key: string, now: number): "claimed" | "done" | "busy" {
  const was = deliveries.get(key);
  if (was?.done) return "done";
  if (was && now - was.at < CLOUD_AGENT_HOOK_STALE_MS) return "busy";
  deliveries.delete(key);
  deliveries.set(key, { done: false, at: now });
  // 按插入顺序丢最老的 (网关重试最晚 24 小时, 内存只防同一实例里的重投)
  while (deliveries.size > DELIVERY_MAX) deliveries.delete(deliveries.keys().next().value!);
  return "claimed";
}

/** 单测用: 清掉内存里的投递记录, 相当于 DO 被回收。 */
export const resetDeliveries = () => deliveries.clear();

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const obj = (v: unknown): Obj | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : null);

/** 支持逗号分隔的多个签名, 轮换 24 小时内新旧 secret 都能过。 */
async function signatureOk(header: string, secrets: string[], text: string): Promise<boolean> {
  const values = header
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean)
    .map((v) => (v.startsWith(SIG_PREFIX) ? v.slice(SIG_PREFIX.length) : v).toLowerCase());
  if (!values.length) return false;
  for (const secret of secrets) {
    const want = await hmac(secret, text);
    if (values.some((v) => safeEqual(v, want))) return true;
  }
  return false;
}

/** 回调所在会话的消息; 认不出会话或取不到返回 null。 */
async function listOf(svc: CloudAgentService, gateway: string, sent: SentInput, body: HookBody): Promise<CloudMessage[] | null> {
  const botId = str(body.botId) || sent.agentId || "";
  const eventScope = str(body.accountId) && str(body.projectId) ? { accountId: str(body.accountId), projectId: str(body.projectId) } : null;
  const savedScope = sent.accountId && sent.projectId ? { accountId: sent.accountId, projectId: sent.projectId } : null;
  const scope: { accountId?: string; projectId?: string } = eventScope ?? savedScope ?? {};
  if (!botId && !scope.accountId) return null;
  return svc.messages(gateway, botId, scope).catch(() => null);
}

/** 取回复正文: 优先用现有 messages 接口按 messageId 取归一化消息, 取不到退回 preview。 */
async function replyText(svc: CloudAgentService, gateway: string, sent: SentInput, body: HookBody): Promise<string> {
  const preview = str(body.preview).slice(0, PREVIEW_MAX);
  const messageId = str(body.messageId);
  if (!messageId) return preview || NO_TEXT;
  const list = await listOf(svc, gateway, sent, body);
  const id = listId(list, messageId);
  const found = id ? list?.find((m) => m.id === id) : undefined;
  return found?.text?.trim() || preview || NO_TEXT;
}

/** 桥接回发的首段 (#674 #687): 这次回调时把 from 那次转发起它已写完的回复按网关顺序排成回合卡部件, 附件先放占位并列出来交给盯梢去存 (取字节慢, 网关回调 10 秒就断); 一条都对不上退回 replyText。cur 是排进去的最后一条 (盯梢的游标, #681), 不知道时为空。 */
// segs (#2350): 排进去的每条上游回复, 接上卡后推成段 (段号按 id); 对不上会话退回 replyText 时为空
async function turnFirst(svc: CloudAgentService, gateway: string, sent: SentInput, body: HookBody, from: string): Promise<{ parts: MsgCardPart[]; cur: string; media: CloudMedia[]; segs: SegIn[] }> {
  const list = await listOf(svc, gateway, sent, body);
  const all = list ? turnReplies(list, from, sent.messageId, listId(list, str(body.messageId)) || undefined) : [];
  if (all.length) return { parts: turnParts(all), cur: all.at(-1)!.id, media: all.flatMap((m) => m.media ?? []), segs: all.map((m) => ({ id: m.id, parts: turnParts([m]) })) };
  return { parts: [{ type: "markdown", text: await replyText(svc, gateway, sent, body) }], cur: watchCursor(list, str(body.messageId), sent.messageId), media: [], segs: [] };
}

/** 回复落定后转进绑定这个对话的群归档 (#641, 切点 agent.reply.archive); 对不上任何授权就什么都不发。 */
async function archive(svc: CloudAgentService, core: Core, gateway: string, body: HookBody, sent?: SentInput): Promise<void> {
  // 回合结束标记不是新回复, 不再归档一遍 (#756)
  if (body.final === true) return;
  const accountId = sent?.accountId || str(body.accountId);
  const projectId = sent?.projectId || str(body.projectId);
  if (!accountId || !projectId) return;
  const status = str(body.status) || "done";
  const ok = status !== "error" && status !== "interrupted";
  // DO 回收后同一投递再来 (#1360): 这条回复归档过就不再发; 对不上发送行的只靠内存去重
  if (sent?.messageId && !(await svc.claimArchive(gateway, sent.messageId, str(body.messageId) || status))) return;
  const text = ok ? await replyText(svc, gateway, sent ?? { messageId: "", agentId: str(body.botId), accountId, projectId, text: "" }, body) : str(body.error) || status;
  await replyArchive(core, { uid: svc.uid, gateway, accountId, projectId, text, status: ok ? "done" : status });
}

/** hxoad 回调带来的会话 (#1427): 只认 via=hxoad, 非 lost, 条数不超过取会话上限的数组, 按 messages 同一套归一化 (不出网); 否则不带, 照旧出网取。网关自己的回调从不带。 */
async function carriedOf(svc: CloudAgentService, gateway: string, body: HookBody, sent: Pick<RunRow, "accountId" | "projectId">): Promise<{ list?: CloudMessage[] }> {
  if (body.via !== "hxoad" || body.watch === "lost" || !Array.isArray(body.messages) || body.messages.length > CLOUD_AGENT_MAX_MESSAGE_LIMIT) return {};
  // 同 messages: 按会话取的带 accountId, 按 bot 取的不带
  const accountId = str(body.accountId) && str(body.projectId) ? str(body.accountId) : sent.accountId && sent.projectId ? sent.accountId : undefined;
  return { list: body.messages.map(normalizerOf(gateway, (await svc.direct(gateway)).base, accountId)) };
}

/** 回复对上一次桥接转发 (#672) 时以它的身份发回原群; 对不上返回 false。回调只说明第一条回复写完 (#681): 首段开张回合卡 (#687) 后登记盯梢, 后续回复由闹钟取回陆续接上卡; 登记不了就当场定稿。 */
export async function bridge(svc: CloudAgentService, hub: CloudAgentHub, core: Core, gateway: string, body: HookBody, sent: Pick<RunRow, "messageId" | "agentId" | "accountId" | "projectId" | "text">): Promise<boolean> {
  const mid = sent.messageId;
  const row = core.ctx?.store.bridgeByMid(gateway, mid);
  if (!core.ctx || !row) return false;
  const status = str(body.status) || "done";
  const ok = status !== "error" && status !== "interrupted";
  // 已判出错的又回调成功 (#790): 上游其实没停, 重开回合, 下面按首段接上卡
  const reopened = row.state === "failed" && ok && (await core.ctx.bridgeAlive(gateway, mid, ""));
  // 这一回合已开张 (同一 replyTo 又来回调, 逐条回调的网关 #756): 不在回调里取, 叫醒盯梢马上取并接上卡, 也不归档
  if (row.state !== "forwarded" && !reopened) {
    // 盯梢中上游以 interrupted / error 收尾 (#2403, BotArk #111 游标丢失, 连续取不到; 带 final 才算收尾, 没带的同 #1266 当网关等不及): 记下原因, 取完剩下的按中断落定
    const stop = !ok && body.final === true ? `${BRIDGE_REASON.interrupted}${str(body.error) ? ` (上游: ${str(body.error).slice(0, STOP_ERR_MAX)})` : ""}` : undefined;
    if (hub.bridges && hub.ctx) await nudgeBridge(hub.bridges, hub.ctx, gateway, mid, body.final === true, Date.now(), { svc, via: str(body.via), lost: body.watch === "lost", ...(stop ? { stop } : {}), ...(await carriedOf(svc, gateway, body, sent)) });
    return true;
  }
  const at: SentInput = { messageId: mid, agentId: sent.agentId, accountId: sent.accountId, projectId: sent.projectId, text: sent.text };
  // 网关自己等不及回了 interrupted / error, 会话却还在跑 (#790): 不判出错, 续等它后面的回调
  const live = ok ? "" : sessionLive((await listOf(svc, gateway, at, body)) ?? [], mid);
  if (live && (await core.ctx.bridgeAlive(gateway, mid, live))) return true;
  const first = ok ? await turnFirst(svc, gateway, at, body, core.ctx.store.bridgeFirst(row).mid) : { parts: [], cur: "", media: [], segs: [] };
  // 附件由盯梢 (闹钟, 不受回调超时) 存成群文件换掉卡上的占位; 盯不了的定稿时写取不到
  const watch = !!(first.cur && hub.bridges && hub.ctx);
  // 带 final 字段的是逐条回调的网关: 后续回复等推送, 定时只兜底; 首条就是 final 时只剩附件要存
  const push = typeof body.final === "boolean";
  const final = body.final === true;
  try {
    // 网关 run.started 已推过送达 (#1055): 首条回复不再推
    const acked = !!hub.bridges && preAcked(hub.bridges, gateway, mid);
    // 首条就落定 (#22729): 不盯或 final 且没附件要存, 盯梢中间态只记内存, 下面 bridgeEnd 一条写成 replied
    const hold = ok && (!watch || (final && !first.media.length));
    const hit = await core.ctx.bridged(gateway, mid, first.parts, ok, ok ? "" : str(body.error) || status, { acked, hold, ids: first.segs.map((m) => m.id) });
    if (hit && ok) await turnSegs(core, gateway, mid, first.segs).catch((e: unknown) => console.warn("回合段推送失败:", e));
    // 回合失败像额度用完 (#894): 交接包存好, 同组有备用就交给它
    if (hit && !ok) await quotaFailed(core, row, str(body.error) || status).catch((e: unknown) => console.warn("额度切换失败:", e));
    if (!hit || !ok || !core.ctx.bridgeLive(gateway, mid)) return hit;
    if (watch && final && !first.media.length) await core.ctx.bridgeEnd(gateway, mid, "done", undefined, "", "final");
    else if (watch) await watchBridge(hub.bridges!, hub.ctx!, { uid: svc.uid, gid: row.gid, gateway, mid, agentId: str(body.botId) || sent.agentId, ...(at.accountId && at.projectId ? { accountId: at.accountId, projectId: at.projectId } : {}), cur: first.cur, seen: Date.now(), ...(first.media.length ? { media: first.media } : {}), ...(push ? { push } : {}), ...(final ? { done: true } : {}) }, Date.now(), svc);
    else await core.ctx.bridgeEnd(gateway, mid, "done", undefined, "", "final");
    return true;
  } catch (e) {
    // 首段或登记出错: 不留没人盯的 watching
    await core.ctx.bridgeEnd(gateway, mid).catch(() => undefined);
    throw e;
  } finally {
    core.ctx.store.flushHeld();
    await syncBridge(core);
  }
}

async function deliver(svc: CloudAgentService, hub: CloudAgentHub, core: Core, gateway: string, body: HookBody, now: number): Promise<void> {
  const status = str(body.status) || "done";
  const sent = await sentFor(svc, gateway, str(body.replyTo), core, { accountId: str(body.accountId), projectId: str(body.projectId) });
  if (sent) {
    const hookStatus = status === "error" || status === "interrupted" ? status : "done";
    // 运行中插话: 同一会话更早还在跑的发送被这条取代 (Hark 可能把它们并进同一条回复), 一起落定, 不挂到超时
    if (sent.accountId && sent.projectId)
      for (const r of await svc.runs(gateway, now))
        if (r.status === "running" && r.at < sent.at && r.accountId === sent.accountId && r.projectId === sent.projectId) await svc.finishRun(gateway, r.messageId, hookStatus, str(body.error) || undefined, undefined, now);
    // 完成推送 (#685): 重取整轮重画通知群里那张卡片 (第一次落定响一次), 再交给定时跟进接住后面补来的消息
    const hook = { status: hookStatus, ...(str(body.error) ? { error: str(body.error) } : {}), ...(str(body.messageId) ? { messageId: str(body.messageId) } : {}), ...(str(body.preview) ? { preview: str(body.preview).slice(0, PREVIEW_MAX) } : {}) } as const;
    // 桥接回合 (#1350): 群里已有回合卡, 不再画插件通知群那张, 也不排跟进; 只把发送记成落定
    const bridged = !!core.ctx?.store.bridgeByMid(gateway, sent.messageId);
    // 逐条回调的网关 (#756): 标记记进回合行随后端落下, DO 回收后也不再每分钟跟进 (#1700); 记过不重写
    if (!bridged && typeof body.final === "boolean") await svc.store.update(gateway, sent.messageId, (r) => (r.pushed ? null : { ...r, pushed: now }));
    if (!bridged) await syncRun(svc, core, sent, { hook }, now);
    else if (sent.status === "running") await svc.finishRun(gateway, sent.messageId, hookStatus, hook.status === "done" ? undefined : hook.error || undefined, undefined, now);
    // 页面开着等这条回复的不再轮询 (#1169), 收到就重取一次
    core.sockets.toUser(svc.uid, core.users.ownerId(), { t: CA_REPLY_FRAME, gateway, messageId: sent.messageId, status: hookStatus } satisfies CaReplyFrame);
    // 外接令牌直连 ask 等这条的也不再轮询 (#1169, 切点 ctx.stream.ask)
    core.ctx?.stream.ask(svc.uid, gateway, sent.messageId, hookStatus, now);
    // 还有到期跟进才排 (#1700): 逐条回调的落定了就不再叫醒一次
    const after = bridged ? undefined : await svc.sentOf(gateway, sent.messageId);
    if (after && followNext(after, now) !== undefined) await hub.arm(now);
  }
  // 桥接 (#672): 对上群里 @ 的转发就发回原群, 不再归档; 归档失败不影响回调落定 (云端不必重试)
  if (sent && (await bridge(svc, hub, core, gateway, body, sent).catch((e: unknown) => (console.warn("桥接回发失败:", e), true)))) return;
  // 最近一次回调不再记到接入上 (#1360): 网关自己记着, 设置页打开时读
  await archive(svc, core, gateway, body, sent).catch((e: unknown) => console.warn("云 Agent 回复归档失败:", e));
}

/**
 * POST /api/v1/cloud-agent/hook/{id}: 云端回调入口, 不需要 bearer, 但必须验签与防重放。
 * 按 X-Webhook-Delivery 在内存去重 (#1360); 处理失败就删掉去重记录, 让云端按退避重试。
 */
export async function handleCloudAgentHook(core: Core, req: Request, gateway: string): Promise<Response> {
  if (!core.l2a.on(CLOUD_AGENT_PLUGIN)) return pluginOff(req);
  // 回调按接入 id 找到所属账号 (#200), 那个账号没启用就当不存在
  const hub = core.l2a.get(CLOUD_AGENT_PLUGIN) as CloudAgentHub;
  const uid = hub.ownerOf(gateway);
  if (!uid || !core.l2a.on(CLOUD_AGENT_PLUGIN, uid)) return pluginOff(req);
  const svc = hub.of(uid);
  // 计量 (#1639): 回调不带 bearer, 先归接入所属账号, 对上桥接回合后再归那把令牌 (bridgedSent)
  core.meter?.as(whoOfUid(uid, core.users.ownerId()));
  const raw = await req.text();
  const now = Date.now();
  const target = await svc.hookSecrets(gateway, now);
  if (!target) throw new ApiFail(404, "not_found", "没有这条接入的回调");
  const hookId = req.headers.get(ID_HEADER);
  if (!hookId || !safeEqual(hookId, target.hookId)) throw new ApiFail(401, "unauthorized", "回调 id 不对");
  const stamp = Number(req.headers.get(TS_HEADER) ?? "");
  if (!Number.isFinite(stamp) || Math.abs(now - stamp * 1000) > MAX_SKEW_MS) throw new ApiFail(401, "unauthorized", "回调时间戳过期");
  const signature = req.headers.get(SIG_HEADER);
  if (!signature || !(await signatureOk(signature, target.secrets, `${stamp}.${raw}`))) throw new ApiFail(401, "unauthorized", "回调签名不正确");
  const delivery = req.headers.get(DELIVERY_HEADER);
  if (!delivery) throw new ApiFail(400, "bad_request", "缺少 X-Webhook-Delivery");
  const key = `${gateway}\n${delivery}`;
  const claim = claimDelivery(key, now);
  if (claim === "done") return json({ ok: true, duplicate: true });
  // 上一次还在处理: 不报成功, 让网关按退避再投, 免得处理途中断了就再也没人接
  if (claim === "busy") throw new ApiFail(409, "conflict", "这次回调还在处理");
  try {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new ApiFail(400, "bad_request", "回调请求体不是 JSON");
    }
    const body = obj(parsed) as HookBody | null;
    if (!body) throw new ApiFail(400, "bad_request", "回调请求体不是 JSON 对象");
    if (body.type === CLOUD_AGENT_HOOK_EVENT) await deliver(svc, hub, core, gateway, body, now);
    else if (body.type === CLOUD_AGENT_RUN_STARTED || body.type === CLOUD_AGENT_RUN_FAILED) await runEvent(svc, hub, core, gateway, body, now);
    deliveries.set(key, { done: true, at: now });
    // hxoad 盯的回合已停 (#1407): 告诉它不用再盯
    if (body.via === "hxoad" && hub.bridges && !bridgeWatching(hub.bridges, gateway, str(body.replyTo))) return json({ ok: true, watching: false });
    return json({ ok: true });
  } catch (e) {
    deliveries.delete(key);
    throw e;
  }
}

/**
 * 迟到的回调 (#25885): 截止时会话里这条之后已有写完的回复, 网关却没对这一条回调 (追问被并进前一件的回合, 回调记在前一条上);
 * 照网关回调 status=done 那条路接回群里: 已判没开工的重开, 首段开张回合卡, 接着盯梢到落定。对不上返回 false。
 */
export async function bridgeLate(hub: CloudAgentHub, core: Core, w: Pick<BridgeWatch, "uid" | "gateway" | "mid" | "agentId" | "accountId" | "projectId">): Promise<boolean> {
  const svc = hub.of(w.uid);
  const scope = w.accountId && w.projectId ? { accountId: w.accountId, projectId: w.projectId } : {};
  return bridge(svc, hub, core, w.gateway, { status: "done", botId: w.agentId, ...scope }, { messageId: w.mid, agentId: w.agentId, ...scope, text: "" });
}
