import { AGENT_KIND_CAPS, ctxSourceId, CLOUD_AGENT_ROOT_GROUPS, CTX_QUOTA_OUT_LEAF, CTX_AGENT_NAME_HINT, CTX_AGENT_NAME_RE, CTX_DISPATCH_LEAF, CTX_DISPATCH_NO_PLATFORM, CTX_RELEASE_LEAF, type CtxAgentPlaced, CTX_NUDGE_GAP_MS, CTX_NUDGE_MAX, CAP_AGENT_GATEWAY, CLOUD_AGENT_CODE, CTX_CID_MAX, cloudQuotaLeft, type CloudAgentWorkspace, type CloudQuotaAccount, type CtxAgentPatchReq, type CtxAgents, type CtxDispatched, type CtxDispatchBridgeReq, type CtxDispatchBridged, type CtxDispatchReq, type CtxGatewayAgent, type CtxGrant, type CtxQuotaMeter, CTX_STREAM_MAX_WAIT_S, CTX_STREAM_Q } from "@hx-aioa/protocol";
import { markCtx } from "./store-schema";
import { initLead, noteInited, withInit } from "./bridge-init";
import { anchorTo, anchored, assertAnchored } from "./bridge-anchor";
import { bridgedSent, runsOf } from "../cloud-agent/bridge-runs";
import { accountQuota, cachedAccountQuota } from "../cloud-agent/account-ops";
import { QUOTA_PENDING, QUOTA_WHOLE_OFF, cloudAgentBusy, gatewayRowsOf, groupLocalLocked, groupPath, isLocalLockedAgent, matchGroups, normalizeQuotaReport, platformLabel, runningSet, withAgentQuota } from "@hx-aioa/protocol";
export { QUOTA_PENDING, QUOTA_WHOLE_OFF, groupPath, matchGroups, platformLabel };
import type { CloudAgentHub } from "../cloud-agent/plugin";
import { capOn } from "../plugins/caps";
import type { CloudAgentService } from "../cloud-agent/service";
import { bareId } from "../cloud-agent/render";
import { seedWorkspace } from "../cloud-agent/ws-seed";
import { assertNotLocalLocked, findAgent, localLockedError, placePatch, restorePatch } from "@hx-aioa/protocol";
import { gwJobUndo, gwLate } from "../cloud-agent/gw-prefetch";
import { laterQuota, laterStale } from "./quota-later";
import { backfill, eachLimit, fillQuota, pickFill, rememberQuota } from "./quota-fill";
import { gwQuotaHits } from "../cloud-agent/gw-prefetch";
import { noteWholeQuota, quotaFillView, wholeQuotaOff } from "../cloud-agent/quota-known";
import { quotaSeen } from "./quota-watch";
import { markRows, onQuotaFail, precheckQuota, recycle } from "./quota-out";
import { agentGate, autoGate, bridgeWs, dropStale, reuseBridge, topicHeldUsable, wsLanded, withBridges } from "./pool";
import { CID_DEDUPE_MS, CODE_CONFLICT, CODE_FORBIDDEN, CODE_NOT_FOUND } from "../constants";
import type { Core } from "../core";
import { agentBook, say } from "../prompts/book";
import { ApiFail, clampInt, json, readJson } from "../http";
import { CTX_TEXT_MAX, ERR_CTX_CID, errCtxPermMissing, ERR_CTX_TEXT, SECOND_MS } from "./constants";
import { type GrantPoints, sendSession } from "./grant-points";
import { aop } from "../aop/run";
import { passGate } from "./dispatch-gate";
import { issueAs } from "./grants-api";
import { noteRenew } from "./renew-audit";
import { bad, guardedReader, roomDenied } from "./read";
import type { CtxReq } from "./route";
import { askAnswered, askOpened } from "./thread";
import { attachBridge } from "../converge/write";

// 调度网关 Agent (#861): 外接令牌经颁发人的网关给云 Agent 发活, 相当于给颁发人加一个队友; 权限由颁发人勾 dispatch 控制
const PERM = "dispatch";
const ID_MAX = 128;
const ERR_NO_GATEWAY = "颁发人没有云 Agent 网关";
const ERR_NOT_MINE = "网关不属于颁发人";
const ERR_NO_MESSAGE = "网关没有回消息 id";
const ERR_NO_RUN = "颁发人的网关里没有这条派活";
const ERR_ID = "gateway 与 agentId 必填";
const ERR_NO_GROUP = "网关里没有这个分组";
const ERR_PATCH = "要给 name 或 group (名字最多 64 字)";
const NAME_MAX = 64;
const FAILED = ["error", "interrupted"];
const forbidden = (t: string) => new ApiFail(403, CODE_FORBIDDEN, t);
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const idOk = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= ID_MAX;

/** 颁发人的网关服务: 要 dispatch 权限, 颁发人开着云 Agent 插件。 */
export function serviceOf(core: Core, g: CtxGrant): CloudAgentService {
  if (!g.perms.includes(PERM)) throw forbidden(errCtxPermMissing(PERM));
  const hub = capOn<CloudAgentHub>(core, CAP_AGENT_GATEWAY, g.uid);
  if (!hub) throw forbidden(ERR_NO_GATEWAY);
  return hub.of(g.uid);
}

async function mineOf(svc: CloudAgentService, gateway: string): Promise<void> {
  if (!(await svc.list()).some((x) => x.id === gateway)) throw forbidden(ERR_NOT_MINE);
}

type P<K extends keyof GrantPoints> = GrantPoints[K];

export const QUOTA_MS = 60_000;
// 网关没有整份 GET /quota 时才逐个账号查, 超过这么多个不查 (Worker 子请求有上限, #877 主人 619 个 Agent 时额度全空就是逐个查超限)
const QUOTA_FANOUT_MAX = 20;
// 逐个查时同时在飞的上限 (#1033 片5)
const QUOTA_CONCURRENCY = 4;
// 列表最多等额度这么久 (#1033 片5): 网关 /quota 慢时先回不带额度的列表, 额度在后台取完进缓存, 下次查直接用
export const QUOTA_WAIT_MS = 8_000;
// 额度缓存多久内直接用, 不再打网关 (CLI 重试与连查不重复触发网关 /quota)
export const QUOTA_TTL_MS = 30_000;

/** 一个网关的额度: 一次 GET /quota 取全部账号; 网关不给整份时账号少才逐个查。 */
export async function quotaMap(svc: CloudAgentService, gateway: string, accounts: string[]): Promise<Map<string, CloudQuotaAccount>> {
  // 失败或超时一次就熔断 (#1808), 成功解除; Worker 代取重放的超时也走这里
  const raw = await svc.call(gateway, "GET", "/quota", undefined, QUOTA_MS).catch((e: unknown) => (noteWholeQuota(svc.uid, gateway, false), Promise.reject(e)));
  noteWholeQuota(svc.uid, gateway, true);
  const report = normalizeQuotaReport(raw);
  const map = new Map(report.accounts.filter((a) => a.accountId).map((a) => [a.accountId, a]));
  if (map.size || accounts.length > QUOTA_FANOUT_MAX) return map;
  await eachLimit(accounts, QUOTA_CONCURRENCY, async (id) => void map.set(id, await accountQuota(svc, gateway, id).catch((e: unknown) => ({ accountId: id, meters: [], error: errText(e) }))));
  return map;
}

// later: 在飞的是 Worker 后台送回的那份 (#1569), 等它不占 DO 墙钟
type QuotaSlot = { at: number; map?: Map<string, CloudQuotaAccount>; flight?: Promise<Map<string, CloudQuotaAccount>>; later?: boolean };
// 每个颁发人的网关服务一份: 网关 id → 最近一次额度与在飞的请求 (服务实例随 DO 常驻, 换实例自然清空)
export const quotaSlots = new WeakMap<CloudAgentService, Map<string, QuotaSlot>>();

type QuotaRead = { map: Map<string, CloudQuotaAccount>; pending: boolean };
/**
 * 带缓存与等待上限的额度 (#1033 片5): 30 秒内的直接用; 同一网关同时只有一个请求在飞, 并发与重试都等它;
 * 最多等 QUOTA_WAIT_MS, 没回就先给上一份 (没有就空) 并标 pending, 请求照常跑完进缓存; 失败不进缓存, 原样抛给调用方。
 */
export async function cachedQuota(svc: CloudAgentService, gateway: string, accounts: string[], seen: (m: Map<string, CloudQuotaAccount>) => void, now = Date.now(), waitMs = QUOTA_WAIT_MS): Promise<QuotaRead> {
  const slots = quotaSlots.get(svc) ?? (quotaSlots.set(svc, new Map()), quotaSlots.get(svc)!);
  const slot = slots.get(gateway) ?? (slots.set(gateway, { at: 0 }), slots.get(gateway)!);
  if (slot.flight && laterStale(svc.uid, gateway, QUOTA_MS, now)) Object.assign(slot, { flight: undefined, later: false });
  if (slot.map && now - slot.at < QUOTA_TTL_MS) return { map: slot.map, pending: false };
  // Worker 没等到的额度 (#1569) 由它后台送回, 不在 DO 里再取一遍
  if (!slot.flight) {
    const later = laterQuota(svc.uid, gateway, accounts, QUOTA_MS, now);
    // 作废过的旧请求晚到时不清掉新的在飞
    const f: Promise<Map<string, CloudQuotaAccount>> = (later ?? quotaMap(svc, gateway, accounts)).then(
      (map) => (Object.assign(slot, { at: Date.now(), map }, slot.flight === f ? { flight: undefined, later: false } : {}), seen(map), map),
      (e: unknown) => (slot.flight === f && Object.assign(slot, { flight: undefined, later: false }), Promise.reject(e)),
    );
    Object.assign(slot, { flight: f, later: !!later });
  }
  const flight = slot.flight!;
  if (slot.later || gwLate(gateway)) waitMs = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((r) => (timer = setTimeout(() => r(null), waitMs)));
  // 等不到的请求在后台跑完, 它的失败不算未处理
  flight.catch(() => undefined);
  try {
    const map = await Promise.race([flight, late]);
    return map ? { map, pending: false } : { map: slot.map ?? new Map(), pending: true };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const platformOf = (ws: CloudAgentWorkspace, accountId: string): string | undefined => ws.accounts.find((x) => x.id === accountId)?.platform;
const pathList = (groups: CloudAgentWorkspace["groups"]): string => groups.map((g) => groupPath(groups, g.id).join("/")).join(", ");

/** 一个网关的 Agent 行 (带分组名与忙闲); group 给了只留这一组 (名或 id, 不分大小写)。 */
async function gatewayRows(core: Core, svc: CloudAgentService, gw: { id: string; name: string }, group?: string, platform?: string, now = Date.now()) {
  const ws = await svc.workspace(gw.id);
  return gatewayRowsOf(gw, ws, runningSet(await runsOf(core, svc, gw.id, now), now), group, platform, now);
}

/** ctx.dispatch.agents 的 core: 颁发人每条网关的 Agent (分组名, 忙闲), 取不到的网关记进 errors; quota / full 时每个网关一次 GET /quota; full 只留额度满的。 */
export const agentsCore =
  (core: Core) =>
  async ({ grant, quota, group, full, platform, pick }: P<"ctx.dispatch.agents">["in"]): Promise<CtxAgents> => {
    const svc = serviceOf(core, grant);
    const errors: NonNullable<CtxAgents["errors"]> = [];
    const groups: NonNullable<CtxAgents["groups"]> = [];
    const lists = await Promise.all(
      (await svc.list()).map(async (gw) => {
        try {
          const r = await gatewayRows(core, svc, gw, group, platform);
          withBridges(core, grant.uid, r.rows);
          groups.push(...r.groups);
          if (!quota && !full) return (markRows(grant.uid, r.rows, new Map()), r.rows);
          const accounts = [...new Set(r.rows.flatMap((a) => (a.accountId ? [a.accountId] : [])))];
          // 已在 额度用完 分组里的 (网关上记着, #1360 越线状态不落库后回收时据此认用完)
          const outAgents = new Set(r.rows.flatMap((a) => (a.group === CTX_QUOTA_OUT_LEAF ? [a.agentId] : [])));
          const seen = (m: Map<string, CloudQuotaAccount>) => void (rememberQuota(grant.uid, gw.id, m.values()), quotaSeen(core, grant.uid, gw.id, [...m.values()], Date.now(), outAgents).catch(() => undefined));
          // 整份熔断里不取 (#1808), 行全从读数簿回填, 没有的逐个补读
          const off = wholeQuotaOff(grant.uid, gw.id);
          const q = off ? { map: new Map<string, CloudQuotaAccount>(), pending: false } : await cachedQuota(svc, gw.id, accounts, seen).catch((e: unknown) => (errors.push({ gateway: gw.id, error: `额度取不到: ${errText(e)}` }), { map: new Map<string, CloudQuotaAccount>(), pending: false }));
          if (off || q.pending) errors.push({ gateway: gw.id, error: off ? QUOTA_WHOLE_OFF : QUOTA_PENDING });
          const read = backfill(grant.uid, r.rows, q.map, true);
          // #1158 P3: 额度用完的标出来, 不忙没在干活的移出待命池
          await recycle(core, grant, gw.id, markRows(grant.uid, r.rows, read));
          return r.rows;
        } catch (e) {
          errors.push({ gateway: gw.id, error: errText(e) });
          return [];
        }
      }),
    );
    const all = lists.flat();
    // 选人顺带逐个补读 (#1808): Worker 这次代取到的单账号额度当场读进读数簿, 该补的排进下一次代取; pick 回填后仍无人可派再单查几个 (#1783); 读完从读数簿回填
    if (quota || full) {
      const read = (a: { gateway: string; accountId: string }) => cachedAccountQuota(svc, a.gateway, a.accountId).then((r) => r.q);
      await fillQuota(grant.uid, all, read, gwQuotaHits());
      if (pick) await pickFill(grant.uid, all, read);
      for (const rows of lists) markRows(grant.uid, rows, backfill(grant.uid, rows, new Map(), false));
    }
    const agents = all.filter((a) => !full || a.quotaFull === true);
    // 补读概况 (#1808 第三刀): 每个网关读数簿几条, 退避/刚排过几个, 最近一批各种结果, ctx pool --json 可见
    const quotaFill = quota || full ? [...new Set(all.map((a) => a.gateway))].map((gateway) => ({ gateway, ...quotaFillView(grant.uid, gateway) })) : [];
    return { agents, ...(groups.length ? { groups } : {}), ...(errors.length ? { errors } : {}), ...(quotaFill.length ? { quotaFill } : {}) };
  };

/** ctx.dispatch.patch 的 core: 分组按 id 或名字找, create 时没有就建; 经网关工作区元数据接口改名字与分组。 */
export const patchCore =
  (core: Core) =>
  async ({ grant, gateway, agentId, patch }: P<"ctx.dispatch.patch">["in"]): Promise<CtxGatewayAgent> => {
    const svc = serviceOf(core, grant);
    await mineOf(svc, gateway);
    await assertNotLocalLocked(svc, gateway, { agentId });
    const ws = await svc.workspace(gateway);
    let groupId: string | undefined;
    if (patch.group) {
      const hits = matchGroups(ws.groups, patch.group);
      if (hits.length > 1) throw new ApiFail(409, CLOUD_AGENT_CODE, `分组 ${patch.group} 有 ${hits.length} 个同名, 写全路径: ${hits.map((id) => groupPath(ws.groups, id).join("/")).join(", ")}`);
      if (hits[0]) groupId = hits[0];
      else if (patch.create) groupId = (await svc.addGroup(gateway, patch.group.trim())).id;
      else throw new ApiFail(404, CODE_NOT_FOUND, `${ERR_NO_GROUP}: ${patch.group}; 现有 ${pathList(ws.groups)}`);
    }
    if (groupId && groupLocalLocked(ws.groups, groupId)) throw new ApiFail(403, "account_locked_local_only", "目标分组属于本地锁定分组，仅本地使用，不能远程移入");
    const a = await svc.patchAgent(gateway, agentId, { ...(patch.name ? { name: patch.name } : {}), ...(groupId ? { groupId } : {}) });
    const gwName = (await svc.list()).find((g) => g.id === gateway)?.name ?? gateway;
    const group = groupId ? (ws.groups.find((g) => g.id === groupId)?.name ?? patch.group!.trim()) : ws.groups.find((g) => g.id === a.groupId)?.name;
    return { gateway, gatewayName: gwName, agentId: a.id, name: a.name, ...(a.accountId ? { accountId: a.accountId } : {}), ...(platformOf(ws, a.accountId) ? { platform: platformOf(ws, a.accountId) } : {}), ...(a.groupId ? { groupId: a.groupId } : {}), ...(group ? { group } : {}), busy: cloudAgentBusy(a) };
  };

/** ctx.dispatch.send 的 core: 经 agent.session.send 发 (被拒自动换 IP, #861 a1); 给 projectId 或 fresh 时按 Agent 的账号发。 */
// #2061: 派给没正规接入的 Agent 会只收到一句转述, 没有初始化说明; 明确拦下, 不静默发
export const ERR_NOT_CONNECTED = "这个 Agent 没有正规接入 (颁发人名下没有接它的接入令牌), 收不到初始化说明; 先用 hxaioa ctx dispatch 正规接入它 (接入说明直送它本人), 再在群里 @ 它派活; 这次没有发出去";

/** 颁发人名下接这个网关 Agent 的有效接入令牌 (接入目标同网关同 Agent), 有直送过接入说明且没标需重接的先用它; 没有返回 null。 */
function connectedGrant(core: Core, uid: string, gateway: string, agentId: string): CtxGrant | null {
  const now = Date.now();
  const all = core.ctx.store.grants(uid).filter((g) => g.expires > now && g.target?.gateway === gateway && g.target.agentId === agentId);
  return all.find((g) => anchored(g) && !g.stale) ?? all[0] ?? null;
}

export const sendCore =
  (core: Core) =>
  async ({ grant, req }: P<"ctx.dispatch.send">["in"]) => {
    const svc = serviceOf(core, grant);
    await mineOf(svc, req.gateway);
    const accountId = req.projectId || req.fresh ? (await svc.agent(req.gateway, req.agentId)).accountId || undefined : undefined;
    await assertNotLocalLocked(svc, req.gateway, { agentId: req.agentId, ...(accountId ? { accountId } : {}) });
    // 收活的 Agent 要有正规接入 (#2061); 直送过接入说明的只进那个对话 (#2107), 要新开或进别的对话 409 不发; 其余没收过初始化说明的对话先带原文
    const peer = connectedGrant(core, grant.uid, req.gateway, req.agentId);
    if (!peer) throw new ApiFail(409, CODE_CONFLICT, ERR_NOT_CONNECTED);
    const to = anchored(peer) && !req.fresh && !req.projectId ? anchorTo(peer) : { ...(accountId ? { accountId } : {}), ...(accountId && req.projectId ? { projectId: req.projectId } : {}) };
    assertAnchored(core, peer, to);
    const lead = await initLead(core, peer, to);
    const out = await sendSession(core, { uid: grant.uid, gateway: req.gateway, agentId: req.agentId, ...to, title: req.title || grant.name, text: withInit(lead, req.text) }).catch(onQuotaFail(core, grant, req.gateway, req.agentId));
    if (!out.messageId) throw new ApiFail(502, CLOUD_AGENT_CODE, ERR_NO_MESSAGE);
    noteInited(core, peer.id, lead, out.projectId ?? to.projectId, to.accountId);
    return { messageId: out.messageId, gateway: req.gateway, agentId: req.agentId, ...(out.accountId ? { accountId: out.accountId } : {}), ...(out.projectId ? { projectId: out.projectId } : {}) };
  };

/** ctx.dispatch.reply 的 core: 在颁发人的网关里按 messageId 找发送记录 (认来源前缀), 再取那个会话里这一回合的全部回复 (#880)。 */
export const replyCore =
  (core: Core) =>
  async ({ grant, messageId }: P<"ctx.dispatch.reply">["in"]) => {
    const svc = serviceOf(core, grant);
    for (const gw of await svc.list()) {
      // 桥接转发不记发送表 (#1360): 回落 ctx_bridge
      const row = (await svc.sentOf(gw.id, messageId)) ?? (bareId(messageId) !== messageId ? await svc.sentOf(gw.id, bareId(messageId)) : undefined) ?? await bridgedSent(core, svc.uid, gw.id, messageId);
      if (!row) continue;
      const scope = row.accountId && row.projectId ? { accountId: row.accountId, projectId: row.projectId } : {};
      const r = await svc.replyRun(gw.id, row.agentId, row.messageId, scope);
      const failed = FAILED.includes(row.status);
      const text = r.turn.map((m) => m.text.trim()).filter(Boolean).join("\n\n");
      return { messageId, pending: !failed && r.pending, ...(text ? { text } : {}), status: row.status, ...(row.error ? { error: row.error } : {}) };
    }
    throw new ApiFail(404, CODE_NOT_FOUND, ERR_NO_RUN);
  };

function parse(raw: unknown): CtxDispatchReq {
  const b = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  if (!idOk(b.gateway) || !idOk(b.agentId)) throw bad(ERR_ID);
  if (typeof b.text !== "string" || !b.text.trim() || b.text.length > CTX_TEXT_MAX) throw bad(ERR_CTX_TEXT);
  if (b.projectId !== undefined && !idOk(b.projectId)) throw bad("projectId 不对");
  if (b.cid !== undefined && !(typeof b.cid === "string" && b.cid && b.cid.length <= CTX_CID_MAX)) throw bad(ERR_CTX_CID);
  const title = typeof b.title === "string" && b.title.trim() ? b.title.trim().slice(0, ID_MAX) : undefined;
  return { gateway: b.gateway.trim(), agentId: b.agentId.trim(), text: b.text, ...(idOk(b.projectId) ? { projectId: b.projectId.trim() } : {}), ...(b.fresh === true ? { fresh: true } : {}), ...(title ? { title } : {}), ...(typeof b.cid === "string" ? { cid: b.cid } : {}) };
}

function patchArg(raw: unknown): CtxAgentPatchReq {
  const b = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const name = typeof b.name === "string" ? b.name.trim() : "";
  const group = typeof b.group === "string" ? b.group.trim() : "";
  if ((!name && !group) || name.length > NAME_MAX || group.length > NAME_MAX) throw bad(ERR_PATCH);
  return { ...(name ? { name } : {}), ...(group ? { group } : {}), ...(b.create === true ? { create: true } : {}) };
}

/** PATCH /ctx/agents/{gateway}/{agentId}: 改名与移组 (#877)。 */
export async function patchAgent(c: CtxReq): Promise<Response> {
  const [gateway, agentId] = c.params.map((x) => decodeURIComponent(x ?? ""));
  if (!idOk(gateway) || !idOk(agentId)) throw bad(ERR_ID);
  const patch = patchArg(await readJson(c.req));
  return json(await aop.run(c.core, "ctx.dispatch.patch", { grant: c.grant, gateway, agentId, patch }, patchCore(c.core)));
}

/**
 * 发活去重 (#880): 同一令牌同一 cid 10 分钟内只真发一次。还在发时重试等同一次的结果, 发成了原样回结果;
 * 上游明确拒了 (4xx, 没送达) 删掉记录可再发; 结果不明 (连不上 / 超时 / 上游 5xx, 网关可能已收下) 记下这个失败原样回, 不再重发。
 * 全站一个 Hub DO, 放内存够用 (CLI 的重试都在一两分钟内); DO 换实例后记录丢失, 同一 cid 会再发一次。
 */
type Sent = { at: number; done: Promise<object>; settled?: boolean };
const sentByCid = new Map<string, Sent>();
const ERR_UNSURE = "; 网关可能已经收下, 同一 cid 不再重发, 先看网关会话确认";
const unsure = (e: unknown) => !(e instanceof ApiFail) || e.status >= 500;

/** 命中同一 cid 回原结果并带 dup (#998), 调度方据此知道这次没有再发。发活 (#880) 与桥接接入共用。 */
export function dedupeSend<T extends object>(key: string | undefined, send: () => Promise<T>, now = Date.now()): Promise<T & { dup?: true }> {
  for (const [k, v] of sentByCid) if (v.settled && now - v.at > CID_DEDUPE_MS) sentByCid.delete(k);
  if (!key) return send();
  const hit = sentByCid.get(key);
  if (hit) return (hit.done as Promise<T>).then((r) => ({ ...r, dup: true as const }));
  const entry: Sent = { at: now, done: send() };
  entry.done = entry.done.then(
    (r) => ((entry.settled = true), r),
    (e: unknown) => {
      entry.settled = true;
      if (!unsure(e)) {
        sentByCid.delete(key);
        throw e;
      }
      const msg = (e instanceof Error ? e.message : String(e)) + ERR_UNSURE;
      throw e instanceof ApiFail ? new ApiFail(e.status, e.code, msg) : new ApiFail(502, CLOUD_AGENT_CODE, msg);
    },
  );
  sentByCid.set(key, entry);
  return entry.done as Promise<T>;
}
// Worker 投递 (#1681) 那一拍定了结果再记: 同一 cid 重试拿投完的结果, 去重规矩同上
export const dedupeAgain = <T extends object>(key: string | undefined, send: () => Promise<T>) => (key && sentByCid.delete(key), dedupeSend(key, send));

export async function dispatch(c: CtxReq): Promise<Response> {
  const { cid, ...req } = parse(await readJson(c.req));
  const s = c.grant.scope;
  // 急停与预算熔断 (#2424): 拦下不发, 409 带原因
  const stop = await passGate(c.core, { uid: c.grant.uid, exit: "dispatch.send", by: ctxSourceId(c.grant.id), ...(s.kind === "room" ? { room: s.channel, ...(s.topic ? { topic: s.topic } : {}) } : {}), to: req.agentId });
  if (stop) throw new ApiFail(409, CODE_CONFLICT, stop);
  const key = cid ? `${c.grant.id}\n${cid}` : undefined;
  const r = await dedupeSend<CtxDispatched>(key, () => aop.run(c.core, "ctx.dispatch.send", { grant: c.grant, req }, sendCore(c.core)));
  // 回复到时只推给发起的令牌 (#1169, 切点 ctx.stream.ask)
  c.core.ctx?.stream.asked(r.messageId, c.grant.id);
  if (!r.dup) askOpened(c.core, c.grant, r, req.text); // ask 是会诊线程的别名 (#2425)
  return json(r);
}

/** GET /ctx/dispatch/{id}[?wait=秒]: 给了 wait 且还没回复时挂起, 这条 ask 有回复或落定才醒再取一次 (#1169, WS 不通时的回退), 不按秒轮询。 */
export async function dispatchReply(c: CtxReq): Promise<Response> {
  const messageId = decodeURIComponent(c.params[0] ?? "");
  const get = () => aop.run(c.core, "ctx.dispatch.reply", { grant: c.grant, messageId }, replyCore(c.core));
  const deadline = Date.now() + clampInt(c.url.searchParams.get(CTX_STREAM_Q.wait), 0, CTX_STREAM_MAX_WAIT_S) * SECOND_MS;
  let since = Date.now();
  let r = await get();
  while (r.pending && Date.now() < deadline) {
    if (!c.core.ctx || (await c.core.ctx.stream.waitAsk(messageId, deadline - Date.now(), since)) === "timeout") break;
    since = Date.now();
    r = await get();
  }
  if (!r.pending) askAnswered(c.core, messageId, r.text);
  return json(deadline > since ? { ...r, waited: true } : r);
}

// 桥接接入 (#893): 被调度的 Agent 是用户触发的云 Agent, 只读群 + 被 @ 时经网关转发, 回复以它的名字回群; 不带工作区时不给 dispatch, 不能再调度别人
const BRIDGE_KIND = "cloud-user";
const NUDGE_PROMPT = "agent-connect-nudge" as const;
const BRIDGE_PERMS = ["read", "send"];
// 带工作区接入是要它干活 (#1484): 调度令牌自己有 dispatch 才一并给, 颁发时 hxoa 切面据此当场记直授
const bridgePerms = (grant: CtxGrant, workspace?: boolean) => (workspace && grant.perms.includes(PERM) ? [...BRIDGE_PERMS, PERM] : BRIDGE_PERMS);
const BRIDGE_TRIGGERS = ["mention"];
const ERR_ROOM = "room 必填", ERR_TOPIC = "topic 要是正整数";

export function parseBridge(raw: unknown): CtxDispatchBridgeReq {
  const b = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  if (!idOk(b.gateway) || !idOk(b.agentId)) throw bad(ERR_ID);
  if (!idOk(b.room)) throw bad(ERR_ROOM);
  if (b.topic !== undefined && !(typeof b.topic === "number" && Number.isSafeInteger(b.topic) && b.topic > 0)) throw bad(ERR_TOPIC);
  const name = typeof b.name === "string" ? b.name.trim() : "";
  if (!CTX_AGENT_NAME_RE.test(name)) throw bad(`name 必填: ${CTX_AGENT_NAME_HINT}`);
  if (b.cid !== undefined && !(typeof b.cid === "string" && b.cid && b.cid.length <= CTX_CID_MAX)) throw bad(ERR_CTX_CID);
  return { gateway: b.gateway.trim(), agentId: b.agentId.trim(), room: b.room.trim(), ...(typeof b.topic === "number" ? { topic: b.topic } : {}), name, ...bridgeWs(b), ...(typeof b.cid === "string" ? { cid: b.cid } : {}), ...(b.auto === true ? { auto: true as const } : {}) };
}

/** ctx.dispatch.bridge 的 core: 以颁发人名义给网关 Agent 颁桥接令牌 (范围 = 群或议题), 接入说明 (含它自己的 ctx 令牌与工作区登录) 由服务端直送到它账号的新对话; 调度方拿不到令牌明文。送不到收回令牌, 502。 */
const ERR_NUDGE_SPENT = `它还没报到, 已劝过 ${CTX_NUDGE_MAX} 次; 换个网关账号调度`;

/** 同一颁发人之前调度到同一群 / 议题, 送达了但还没报到 (没用令牌登录过) 的那把; 重复调度不铸新令牌 (#893 幂等)。 */
function unjoined(core: Core, uid: string, req: CtxDispatchBridgeReq, now: number): CtxGrant | undefined {
  return core.ctx.store.grants(uid).find((g) => g.expires > now && !g.joined && g.delivered && g.target?.gateway === req.gateway && g.target.agentId === req.agentId && g.scope.kind === "room" && g.scope.channel === req.room && g.scope.topic === req.topic);
}

/** 接入劝导: 在同一接入对话追发只读劝导 (提示词 agent-connect-nudge, 不进群与桥接转发); 间隔内重复调度不再发, 用尽报错。返回已劝次数。 */
async function nudge(core: Core, g: CtxGrant, now: number): Promise<number> {
  const n = g.nudged?.n ?? 0;
  if (g.nudged && now - g.nudged.at < CTX_NUDGE_GAP_MS) return n;
  if (n >= CTX_NUDGE_MAX) throw new ApiFail(409, CODE_CONFLICT, ERR_NUDGE_SPENT);
  const t = g.target!;
  const text = say(agentBook(core.prompts, g), NUDGE_PROMPT, { name: g.name, roomId: g.scope.kind === "room" ? g.scope.channel : "" });
  await sendSession(core, { uid: g.uid, gateway: t.gateway, agentId: t.agentId, ...(t.accountId ? { accountId: t.accountId } : {}), ...(t.projectId ? { projectId: t.projectId } : {}), title: g.name, text });
  core.ctx.store.update({ ...g, nudged: { n: n + 1, at: now } });
  return n + 1;
}

const ERR_PLACE = "移组改名失败, 没有桥接";
export const newGroupId = () => "g_" + [...crypto.getRandomValues(new Uint8Array(3))].map((b) => b.toString(16).padStart(2, "0")).join("");

/** ctx.dispatch.place 的 core (#906): 调度接入前把 Agent 放进 AIOA使用中/<平台>/调度中 (缺的分组现建) 并改成调度给的名字, 一次提交。 */
export const placeCore =
  (core: Core) =>
  async ({ grant, gateway, agentId, name }: P<"ctx.dispatch.place">["in"]): Promise<CtxAgentPlaced> => {
    const svc = serviceOf(core, grant);
    let groupId = "";
    const next = await svc.updateWorkspace(gateway, (c) => {
      const a = c.agents.find((x) => x.id === agentId);
      if (!a) throw new ApiFail(404, CODE_NOT_FOUND, `Agent ${agentId} 不存在`);
      if (isLocalLockedAgent(c, a)) throw localLockedError(c, { agentId, groupId: a.groupId, accountId: a.accountId });
      const r = placePatch(c, agentId, CLOUD_AGENT_ROOT_GROUPS[0].id, [platformLabel(platformOf(c, a.accountId)), CTX_DISPATCH_LEAF], name, newGroupId);
      groupId = r.groupId;
      return r.patch;
    });
    return { groupId, path: groupPath(next.groups, groupId), name };
  };

/** ctx.dispatch.unplace 的 core (#906): 桥接令牌释放 (结议题删除, 吊销, 过期, 自己结束) 后, 它还在 AIOA使用中 下且没有别的有效桥接令牌指着它, 就移回 未使用/<平台>/空闲 (缺的分组现建, 名字不动); 已被人手移出 AIOA使用中 的不碰。 */
export const unplaceCore =
  (core: Core) =>
  async ({ grant }: P<"ctx.dispatch.unplace">["in"]): Promise<CtxAgentPlaced | null> => {
    const t = grant.target;
    const hub = AGENT_KIND_CAPS[grant.kind].bridged && t?.gateway && t.agentId ? capOn<CloudAgentHub>(core, CAP_AGENT_GATEWAY, grant.uid) : undefined;
    if (!hub || !t?.gateway || !t.agentId) return null;
    const now = Date.now();
    const alive = core.ctx.store.grants(grant.uid).some((g) => g.id !== grant.id && AGENT_KIND_CAPS[g.kind].bridged && g.expires > now && g.target?.gateway === t.gateway && g.target.agentId === t.agentId);
    if (alive) return null;
    const svc = hub.of(grant.uid);
    const ws = await svc.workspace(t.gateway);
    const a = ws.agents.find((x) => x.id === t.agentId);
    if (!a || groupPath(ws.groups, a.groupId)[0] !== CLOUD_AGENT_ROOT_GROUPS[0].name) return null;
    if (isLocalLockedAgent(ws, a)) return null;
    let groupId = "";
    const next = await svc.updateWorkspace(t.gateway, (c) => {
      const r = placePatch(c, a.id, CLOUD_AGENT_ROOT_GROUPS[2].id, [platformLabel(platformOf(c, a.accountId)), CTX_RELEASE_LEAF], a.name, newGroupId);
      groupId = r.groupId;
      return r.patch;
    });
    return { groupId, path: groupPath(next.groups, groupId), name: a.name };
  };

// #1853 线上: 自动换人开桥接要的服务地址只在内存时, DO 回收后的那轮对账一条都没换; 开桥接时 (本来就要写库) 顺手记进 ctx_mark, 地址变了才写
const SWAP_BASE_MARK = "auto_swap_base";
let kept = "";
export const storedBase = (sql: SqlStorage): string | undefined => sql.exec<{ v: string }>("SELECT v FROM ctx_mark WHERE k = ?", SWAP_BASE_MARK).toArray()[0]?.v;
/** 开桥接时调: 这个实例还没记过这个地址就核一次库, 不同才写一行; 记不下只打日志, 不挡开桥接。 */
export function keepBase(core: Core, url: URL): void {
  if (kept === url.origin) return;
  try {
    if (storedBase(core.ctx.store.sql) !== url.origin) markCtx(core.ctx.store.sql, SWAP_BASE_MARK, url.origin);
    kept = url.origin;
  } catch (e) {
    console.warn("自动换人的服务地址没记下:", e);
  }
}

export const bridgeCore =
  (core: Core, url: URL) =>
  async ({ grant, req }: P<"ctx.dispatch.bridge">["in"]): Promise<CtxDispatchBridged> => {
    keepBase(core, url), (req = attachBridge(core, ctxSourceId(grant.id), req)); // 回合挂议题 (#2426 turn.attach)
    const svc = serviceOf(core, grant);
    await mineOf(svc, req.gateway);
    // #2040: 本地锁定检查与找人共用一次整份读, 移组改名第一次提交也拿它当基线 (带 rev, 落后照旧重读)
    let wsP: Promise<CloudAgentWorkspace> | undefined;
    const wsOnce = () => (wsP ??= svc.workspace(req.gateway));
    await assertNotLocalLocked(typeof svc.workspace === "function" ? { workspace: wsOnce } : svc, req.gateway, { agentId: req.agentId });
    // #1821: 带工作区接先收回没带工作区的旧接入并清 工作区没开 拒接; 取消重开 (reconnect) 照新接走, 不劝导不复用不过闸门
    await dropStale(core, grant.uid, req);
    const pending = req.reconnect ? undefined : unjoined(core, grant.uid, req, Date.now());
    if (pending) return { grant: pending, delivered: true, nudged: await nudge(core, pending, Date.now()) };
    // #1853: 系统自己挑人 (auto) 时同议题已有空闲 / 在干 / 待报到且额度可派的别人就复用它, 不再接新人; 点名 (#1929) 只认点名的人
    const held = req.auto ? await topicHeldUsable(core, grant, () => svc, req) : undefined;
    if (held) return { grant: held.g, delivered: true, reused: { name: held.b.name, state: held.b.state } };
    const was = await wsOnce(), before = findAgent(was, req.agentId) ?? (await svc.agent(req.gateway, req.agentId));
    // #1266: 复用与新接都先预检额度 (用完 402) 再过选人闸门 (忙, 叫不醒, 拒绝接活 409), 调度方据此换人; auto 再按 pickBlock 核额度 (#1929)
    const reading = await precheckQuota(core, grant, svc, req.gateway, before);
    if (!req.reconnect) agentGate(core, grant.uid, req.gateway, req.agentId, before);
    if (req.auto) autoGate(before.name, reading);
    // #1251: 已接入且空闲的同议题原样复用; #2107: 换议题或需重接的收回旧接入, 照新接的走 (新开会话直送接入说明), 结果带 renewed
    const reused = req.reconnect ? null : await reuseBridge(core, grant.uid, req);
    if (reused && "grant" in reused) return reused;
    const renewed = reused?.renew;
    const accountId = before.accountId || undefined;
    // #2142: 自动重接 (renewed) 新接成败都落一行审计
    const audit = (newGid: string, error?: string) =>
      renewed && noteRenew(core.ctx.store.sql, { at: Date.now(), uid: grant.uid, oldGid: renewed.from, newGid, gateway: req.gateway, agentId: req.agentId, accountId: accountId ?? "", name: req.name, room: req.room, ...(req.topic ? { topic: req.topic } : {}), ...(renewed.fromTopic ? { fromTopic: renewed.fromTopic } : {}), why: renewed.why, ok: !error, ...(error ? { error } : {}) });
    // 先移组改名 (#906), 失败就不桥接; 桥接失败再把组和名改回去 (原组变空被回收 #1098 就补建), 不留半成品
    seedWorkspace(svc, req.gateway, was);
    const placed = await aop.run(core, "ctx.dispatch.place", { grant, gateway: req.gateway, agentId: req.agentId, name: req.name }, placeCore(core)).catch((e: unknown) => {
      audit("", `${ERR_PLACE}: ${errText(e)}`);
      throw new ApiFail(e instanceof ApiFail ? e.status : 502, CLOUD_AGENT_CODE, `${ERR_PLACE}: ${errText(e)}`);
    });
    const undo: BridgeUndo = { groups: was.groups, name: before.name, ...(before.groupId ? { groupId: before.groupId } : {}) };
    gwJobUndo(undo);
    const target = { gateway: req.gateway, agentId: req.agentId, ...(accountId ? { accountId } : {}) };
    const scope = req.scope ?? { kind: "room", channel: req.room, ...(req.topic ? { topic: req.topic } : {}) };
    try {
      const out = await issueAs({ core, url }, grant.uid, { kind: BRIDGE_KIND, scope, perms: bridgePerms(grant, req.workspace), triggers: BRIDGE_TRIGGERS, target, name: req.name, ...(req.workspace ? { workspace: true } : {}) });
      audit(out.grant.id);
      return { grant: out.grant, delivered: true, placed, ...(out.workspaceReport ? { workspaceReport: out.workspaceReport } : {}), ...(renewed ? { renewed: { from: renewed.from, why: renewed.why } } : {}) };
    } catch (e) {
      audit("", errText(e));
      return bridgeUndo(core, grant, req, undo)(e);
    }
  };

// 桥接没接成时把移组改名改回去 (原组变空被回收 #1098 就补建); Worker 投递 (#1681) 没成时那一拍也走这里
export type BridgeUndo = { groups: CloudAgentWorkspace["groups"]; name: string; groupId?: string };
export const bridgeUndo = (core: Core, grant: CtxGrant, req: { gateway: string; agentId: string }, u: BridgeUndo) => async (e: unknown): Promise<never> => {
  await serviceOf(core, grant).updateWorkspace(req.gateway, (c) => restorePatch(c, u.groups, req.agentId, u.name, u.groupId)).catch(() => undefined);
  return onQuotaFail(core, grant, req.gateway, req.agentId)(e);
};
