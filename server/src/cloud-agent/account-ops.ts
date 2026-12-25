import type { CloudAccount, CloudAccountList, CloudAccountQuota, CloudAgentAgentPatch, CloudAgentProject, CloudAgentStopped, CloudProxy, CloudProxyRotated } from "@hx-aioa/protocol";
import { noteStopped } from "./bridge-runs";
import { ApiFail } from "../http";
import { accountMetaBody, normalizeAccounts, normalizeProxy } from "./accounts";
import { retryStale, withBase } from "./meta-rev";
import { normalizeQuotaAccount } from "./quota";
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
