import type { CloudAccount, CloudAccountList, CloudAccountQuota, CloudAgentAgentPatch, CloudAgentProject, CloudProxy, CloudProxyRotated } from "@hx-aioa/protocol";
import { accountMetaBody, normalizeAccounts, normalizeProxy } from "./accounts";
import { normalizeQuotaAccount } from "./quota";
import type { CloudAgentService } from "./service";

const enc = encodeURIComponent;
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const accountPath = (accountId: string) => `/accounts/${enc(accountId)}`;

// 按账号的几种转发 (#187): 每个只打一到两次云端, 名称与分组写回云端, 本地不存

export async function listAccounts(svc: CloudAgentService, id: string): Promise<CloudAccountList> {
  const [raw, ws] = await Promise.all([svc.call(id, "GET", "/accounts"), svc.workspace(id)]);
  return normalizeAccounts(raw, ws);
}

export async function patchAccount(svc: CloudAgentService, id: string, accountId: string, change: CloudAgentAgentPatch): Promise<CloudAccount> {
  const list = await listAccounts(svc, id);
  await svc.call(id, "POST", "/workspace/metadata", accountMetaBody(list, accountId, change));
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

export async function watchAccount(svc: CloudAgentService, id: string, accountId: string, projectId?: string): Promise<{ watching: boolean; projectId?: string }> {
  const body = await svc.call(id, "POST", `${accountPath(accountId)}/watch`, projectId ? { projectId } : {});
  return { watching: body.watching === true, ...(str(body.projectId) ? { projectId: str(body.projectId) } : {}) };
}

export async function createProject(svc: CloudAgentService, id: string, accountId: string, title?: string): Promise<CloudAgentProject> {
  const body = await svc.call(id, "POST", `${accountPath(accountId)}/projects`, title ? { title } : {});
  const p = typeof body.project === "object" && body.project !== null ? (body.project as Record<string, unknown>) : {};
  return { id: str(p.id), kind: str(p.kind) || "project", title: str(p.title) || title || "" };
}
