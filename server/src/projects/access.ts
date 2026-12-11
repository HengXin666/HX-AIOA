import { MAX_TITLE_LENGTH, canManageProject, isIconRef, canSee, type Project, type Workspace } from "@hx-aioa/protocol";
import { CODE_BAD_REQUEST, CODE_CONFLICT, CODE_FORBIDDEN, CODE_NOT_FOUND, ERR_FORBIDDEN } from "../constants";
import type { ReqCtx } from "../core";
import { ApiFail, pathParam, readJson } from "../http";
import { ERR_NAME_EMPTY, ERR_NAME_LONG, ERR_NO_PROJECT, ERR_NOVICE_LOCKED, ERR_NO_WORKSPACE, ERR_PENDING, ROLE_ADMIN, ROLE_MEMBER, STATUS_ACTIVE } from "./constants";
import type { ProjectStore } from "./store";

export type Body = Record<string, unknown>;

export const forbidden = () => new ApiFail(403, CODE_FORBIDDEN, ERR_FORBIDDEN);
export const locked = () => new ApiFail(403, CODE_FORBIDDEN, ERR_NOVICE_LOCKED);
export const bad = (text: string) => new ApiFail(400, CODE_BAD_REQUEST, text);
export const pending = () => new ApiFail(409, CODE_CONFLICT, ERR_PENDING);
export const isIn = <T extends string>(list: readonly T[], v: unknown): v is T => (list as readonly unknown[]).includes(v);
export const roleArg = (v: unknown) => (v === ROLE_ADMIN ? ROLE_ADMIN : ROLE_MEMBER);
export const newId = (prefix: string) => prefix + crypto.randomUUID().replace(/-/g, "").slice(0, 12);

/** 请求者的账号 id: 主人或子号; 接入 key 不能碰项目。 */
export function uidOf(c: ReqCtx): string {
  if (c.who.owner) return c.who.user?.id ?? c.core.users.ownerId();
  const uid = c.who.member?.user.id;
  if (!uid) throw forbidden();
  return uid;
}

export async function body(c: ReqCtx): Promise<Body> {
  const b = await readJson(c.req);
  if (typeof b !== "object" || b === null || Array.isArray(b)) throw bad("请求体必须是 JSON 对象");
  return b as Body;
}

// 工作区与项目图标: undefined 不动, null 清掉回到默认头像
export function iconArg(v: unknown): string | null | undefined {
  if (v === undefined || v === null) return v;
  if (!isIconRef(v)) throw bad("icon 必须是图标名, 或 img: / svg: 加上传得到的 id");
  return v;
}

/** 名字: 必填时缺了报错, 选填时没给返回 undefined。 */
export function nameArg(v: unknown, required: boolean): string | undefined {
  if (v === undefined && !required) return undefined;
  const name = typeof v === "string" ? v.trim() : "";
  if (!name) throw bad(ERR_NAME_EMPTY);
  if (name.length > MAX_TITLE_LENGTH) throw bad(ERR_NAME_LONG);
  return name;
}

export const ordArg = (v: unknown) => (typeof v === "number" && Number.isInteger(v) ? v : undefined);

export function mustWorkspace(store: ProjectStore, id: string): Workspace {
  const w = store.workspace(id);
  if (!w) throw new ApiFail(404, CODE_NOT_FOUND, ERR_NO_WORKSPACE);
  return w;
}

/** 系统管理员或本工作区管理员。 */
export function managesWorkspace(store: ProjectStore, uid: string, ws: string): boolean {
  return store.isSys(uid) || store.workspaceRole(ws, uid) === ROLE_ADMIN;
}

/** 看不到的项目按不存在处理, 不泄露邀请制项目。 */
export function mustSeeProject(store: ProjectStore, uid: string, id: string): Project {
  const p = store.project(id);
  if (!p || !canSee(p, store.viewer(uid, p))) throw new ApiFail(404, CODE_NOT_FOUND, ERR_NO_PROJECT);
  return p;
}

export function mustManageProject(store: ProjectStore, uid: string, id: string): Project {
  const p = mustSeeProject(store, uid, id);
  if (!canManageProject(store.viewer(uid, p))) throw forbidden();
  return p;
}

/** 管得了且已通过审批: 待审批时连发起人也不能拉人, 建群, 放群, 加域。 */
export function mustOpenProject(store: ProjectStore, uid: string, id: string): Project {
  const p = mustManageProject(store, uid, id);
  if (p.status !== STATUS_ACTIVE) throw pending();
  return p;
}

export const idParam = (c: ReqCtx, i = 0) => pathParam(c.params, i);
