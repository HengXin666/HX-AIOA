import { CLOUD_QUOTA_BATCH_CONCURRENCY, CLOUD_QUOTA_SERVE_MS, type CloudAccount, type CloudAccountQuotaItem, type CloudAccountList, type CloudAccountQuota, type CloudAgentAgentPatch, type CloudAgentProject, type CloudAgentStopped, type CloudProxy, type CloudProxyRotated } from "@hx-aioa/protocol";
import { noteStopped } from "./bridge-runs";
import { ApiFail } from "../http";
import { accountMetaBody, normalizeAccounts, normalizeProxy } from "./accounts";
import { retryStale, withBase } from "./meta-rev";
import { normalizeQuotaAccount } from "@hx-aioa/protocol";
import { failKind, quotaReadFailed, rememberQuota } from "./quota-known";
import { withRotate } from "./rotate";
import type { CloudAgentService } from "./service";

const enc = encodeURIComponent;
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const accountPath = (accountId: string) => `/accounts/${enc(accountId)}`;
const STOPPED = "已停止";

// 按账号的几种转发 (#187): 每个只打一到两次云端, 名称与分组写回云端, 本地不存

export async function listAccounts(svc: CloudAgentService, id: string): Promise<CloudAccountList> {
  const [raw, ws] = await Promise.all([svc.call(id, "GET", "/accounts"), svc.workspace(id)]);
  return normalizeAccounts(raw, ws);
}

export async function patchAccount(svc: CloudAgentService, id: string, accountId: string, change: CloudAgentAgentPatch): Promise<CloudAccount> {
  // 带基线 rev 写, 落后重读重放一次 (#975)
  const list = await retryStale(async () => {
    const [raw, ws] = await Promise.all([svc.call(id, "GET", "/accounts"), svc.workspace(id)]);
    const fresh = normalizeAccounts(raw, ws);
    await svc.call(id, "POST", "/workspace/metadata", withBase(accountMetaBody(fresh, accountId, change), ws.rev));
    return fresh;
  });
  const before = list.accounts.find((a) => a.id === accountId)!;
  return { ...before, ...(change.name ? { name: change.name } : {}), ...(change.groupId ? { groupId: change.groupId } : {}), ...(change.pinned !== undefined ? { pinned: change.pinned } : {}) };
}

export async function accountQuota(svc: CloudAgentService, id: string, accountId: string): Promise<CloudAccountQuota> {
  const q = normalizeQuotaAccount(await svc.call(id, "GET", `${accountPath(accountId)}/quota`));
  return { ...q, accountId: q.accountId || accountId };
}

// 账号额度的 Hub 内存缓存 (#1495): 同一 (颁发人, 网关, 账号) CLOUD_QUOTA_SERVE_MS 内的读共用一次网关请求, 同时只有一个在飞; 不落库, 回收就丢
type QuotaHit = { q: CloudAccountQuota; at: number };
const quotaHits = new Map<string, QuotaHit>();
const quotaFlights = new Map<string, Promise<CloudAccountQuota>>();

/** 这批里缓存不新鲜也没在取的账号 (Worker 代取清单, #23241)。 */
export function quotaStale(svc: CloudAgentService, id: string, ids: readonly string[], now = Date.now()): string[] {
  return ids.filter((a) => {
    const key = `${svc.uid}\n${id}\n${a}`;
    const hit = quotaHits.get(key);
    return !(hit && now - hit.at < CLOUD_QUOTA_SERVE_MS) && !quotaFlights.has(key);
  });
}

/** 读一个账号的额度, fresh 为真是这次刚从网关读到 (只有它值得判越线)。 */
export async function cachedAccountQuota(svc: CloudAgentService, id: string, accountId: string, now = Date.now()): Promise<{ q: CloudAccountQuota; fresh: boolean }> {
  const key = `${svc.uid}\n${id}\n${accountId}`;
  const hit = quotaHits.get(key);
  if (hit && now - hit.at < CLOUD_QUOTA_SERVE_MS) return { q: hit.q, fresh: false };
  const going = quotaFlights.get(key);
  if (going) return { q: await going, fresh: false };
  // 所有单账号入口 (网页单个/成批, 派前预检, 选人补读, pick 单查) 的失败都记进读数簿 (#1808 第三刀): 人员池行里写原因, 补读按类退避
  const flight = accountQuota(svc, id, accountId)
    .catch((e: unknown) => {
      const k = failKind(e);
      quotaReadFailed(svc.uid, id, accountId, k.reason, k.soft);
      throw e;
    })
    .finally(() => quotaFlights.delete(key));
  quotaFlights.set(key, flight);
  const q = await flight;
  if (!q.error) (quotaHits.set(key, { q, at: Date.now() }), rememberQuota(svc.uid, id, [q]));
  else quotaReadFailed(svc.uid, id, accountId, q.error);
  return { q, fresh: true };
}

/**
 * 一批账号 (#1571): 照单个接口逐个取 (同一份缓存), 同时最多 CLOUD_QUOTA_BATCH_CONCURRENCY 个打网关; 按 ids 的顺序给。
 * 新读数交给 seen (同单个接口判越线); 单个失败把单个接口会回的错误文字记在它自己那一项。
 */
export async function batchAccountQuota(svc: CloudAgentService, id: string, ids: readonly string[], seen: (q: CloudAccountQuota) => void): Promise<CloudAccountQuotaItem[]> {
  const out: CloudAccountQuotaItem[] = new Array(ids.length);
  let next = 0;
  const worker = async () => {
    for (let k = next++; k < ids.length; k = next++) {
      try {
        const { q, fresh } = await cachedAccountQuota(svc, id, ids[k]!);
        if (fresh) seen(q);
        out[k] = q;
      } catch (e) {
        out[k] = { accountId: ids[k]!, meters: [], failed: e instanceof ApiFail ? e.message : String(e) };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CLOUD_QUOTA_BATCH_CONCURRENCY, ids.length) }, worker));
  return out;
}

/** 单测用: 清掉额度缓存, 相当于 DO 被回收。 */
export const resetAccountQuotaCache = () => (quotaHits.clear(), quotaFlights.clear());

export async function accountProxy(svc: CloudAgentService, id: string, accountId: string): Promise<CloudProxy> {
  return normalizeProxy((await svc.call(id, "GET", `${accountPath(accountId)}/proxy`)).proxy);
}

export async function rotateProxy(svc: CloudAgentService, id: string, accountId: string): Promise<CloudProxyRotated> {
  const body = await svc.call(id, "POST", `${accountPath(accountId)}/proxy/rotate`, {});
  return { proxy: normalizeProxy(body.proxy), probed: num(body.probed), removed: num(body.removed) };
}

export async function deleteProject(svc: CloudAgentService, id: string, accountId: string, projectId: string): Promise<{ deleted: true }> {
  await svc.call(id, "DELETE", `${accountPath(accountId)}/projects/${enc(projectId)}`);
  return { deleted: true };
}

/** 停止会话正在跑的回复: 云端停了就把这个会话还在跑的发送标成中断; 云端还没有停止接口 (404) 时只回 unsupported, 由客户端停本地等待。 */
export async function stopProject(svc: CloudAgentService, id: string, accountId: string, projectId: string, now = Date.now()): Promise<CloudAgentStopped> {
  try {
    await svc.call(id, "POST", `${accountPath(accountId)}/projects/${enc(projectId)}/stop`, {});
  } catch (e) {
    if (e instanceof ApiFail && e.status === 404) return { ok: false, unsupported: true };
    throw e;
  }
  for (const r of await svc.runs(id, now)) if (r.status === "running" && r.accountId === accountId && r.projectId === projectId) await svc.finishRun(id, r.messageId, "interrupted", STOPPED, undefined, now);
  // 桥接转发不在发送表 (#1360): 记下停的时刻, 之前发出的不再算在跑
  noteStopped(svc.uid, id, accountId, projectId, now);
  return { ok: true };
}

export async function watchAccount(svc: CloudAgentService, id: string, accountId: string, projectId?: string): Promise<{ watching: boolean; projectId?: string }> {
  const body = await svc.call(id, "POST", `${accountPath(accountId)}/watch`, projectId ? { projectId } : {});
  return { watching: body.watching === true, ...(str(body.projectId) ? { projectId: str(body.projectId) } : {}) };
}

export async function createProject(svc: CloudAgentService, id: string, accountId: string, title?: string, ms?: number): Promise<CloudAgentProject> {
  const body = await withRotate(svc, id, accountId, () => svc.call(id, "POST", `${accountPath(accountId)}/projects`, title ? { title } : {}, ms));
  const p = typeof body.project === "object" && body.project !== null ? (body.project as Record<string, unknown>) : {};
  return { id: str(p.id), kind: str(p.kind) || "project", title: str(p.title) || title || "" };
}
