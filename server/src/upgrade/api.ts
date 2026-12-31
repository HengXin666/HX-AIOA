import { PATH_DEPLOY_MARKS, PATH_DEPLOY_RESTORE, type DeployRestoreReply, type DeployRestoreRequest } from "@hx-aioa/protocol";
import { CODE_FORBIDDEN, GET, POST } from "../constants";
import { OWNER, route, type ReqCtx, type Route } from "../core";
import { deployOwner } from "../deploy-caps";
import { badJson, fail, json, readJson } from "../http";
import { ERR_DEPLOY_OWNER } from "./constants";

const denied = () => fail(403, ERR_DEPLOY_OWNER, CODE_FORBIDDEN);

function restoreBody(b: unknown): DeployRestoreRequest | null {
  if (!b || typeof b !== "object") return null;
  const { bookmark, at } = b as Record<string, unknown>;
  if (typeof bookmark === "string" && bookmark) return { bookmark };
  if (typeof at === "number" && Number.isFinite(at)) return { at };
  return null;
}

async function restore(c: ReqCtx): Promise<Response> {
  if (!deployOwner(c.who)) return denied();
  const req = restoreBody(await readJson(c.req));
  if (!req) return badJson();
  try {
    const r = await c.core.upgrade.restore(req);
    return json({ ok: true, ...r } satisfies DeployRestoreReply);
  } catch (e) {
    return fail(400, e instanceof Error ? e.message : String(e));
  }
}

// 升级书签 (#2460): 列每个部署版本迁移前的书签与数据版本闸门; 按书签恢复本实例 (下次唤醒生效, 返回撤销用的书签)
export const UPGRADE_ROUTES: Route[] = [
  route(GET, PATH_DEPLOY_MARKS, OWNER, (c) => (deployOwner(c.who) ? json(c.core.upgrade.marks()) : denied())),
  route(POST, PATH_DEPLOY_RESTORE, OWNER, restore),
];
