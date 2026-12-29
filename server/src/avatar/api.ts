import {
  PATH_AVATAR_DEFAULTS,
  PATH_AVATAR_LOCAL,
  PATH_AVATAR_PACK,
  PATH_AVATAR_PACKS,
  PATH_AVATAR_REF,
  PATH_AVATAR_STATE,
  MASCOT_PACK,
  parseHolder,
  parseRef,
  type AvatarKind,
  type AvatarPackPatch,
  type AvatarState,
} from "@hx-aioa/protocol";
import { CODE_FORBIDDEN, DELETE, ERR_FORBIDDEN, GET, PATCH, POST, PUT } from "../constants";
import { type ReqCtx, ROOM, type Route, route } from "../core";
import { fail, json, pathParam, readJson } from "../http";
import { personOf } from "../plugins/who";
import { avatarHolders } from "./holders";
import { avatarCtx, type AvatarChange } from "./points";
import { setAvatar } from "./set";

// 头像统一的接口 (#2123, 路径在协议 avatar.ts): 主人与子号都能读 state, 写都经切点 avatar.set (主人改全部, 颁发人改自己令牌)

const KINDS: readonly AvatarKind[] = ["agent", "gateway", "sender"];
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

async function state(c: ReqCtx, uid: string): Promise<Response> {
  if (!c.core.avatars) return json({ packs: [], defaults: { agent: null, gateway: null, sender: null }, holders: [], conflicts: [], canEdit: false } satisfies AvatarState);
  const ac = await avatarCtx(c.core, uid);
  const { holders, conflicts } = await avatarHolders(c.core, uid, c.who.owner, ac);
  return json({ packs: ac.packs, defaults: ac.defaults, holders, conflicts, canEdit: c.who.owner } satisfies AvatarState);
}

async function change(c: ReqCtx, uid: string, ch: AvatarChange | string): Promise<Response> {
  if (typeof ch === "string") return fail(400, ch);
  const r = await setAvatar(c.core, uid, c.who.owner, ch);
  if (!r.ok) return fail(r.status ?? 400, r.reason ?? "没改成", r.status === 403 ? CODE_FORBIDDEN : undefined);
  return json({ ok: true, ...(r.pack ? { pack: r.pack } : {}) });
}

function refBody(raw: unknown, local = false): AvatarChange | string {
  const b = obj(raw);
  const holder = parseHolder(b?.holder);
  if (!b || !holder) return "holder 是 acct:<网关>/<账号> / grant:<令牌> / src:<来源>";
  if (local) return typeof b.item === "string" ? { type: "ref", holder, ref: { pack: MASCOT_PACK, item: b.item }, local } : "item 是 mascot/NN";
  if (b.ref === null) return { type: "ref", holder, ref: null };
  const ref = parseRef(b.ref);
  return ref ? { type: "ref", holder, ref } : "ref 是 { photo } / { pack, item } / { seed }, 或 null 恢复默认";
}

function defaultsBody(raw: unknown): AvatarChange | string {
  const b = obj(raw);
  if (!b || !KINDS.includes(b.kind as AvatarKind)) return "kind 是 agent / gateway / sender";
  if (b.pack !== null && typeof b.pack !== "string") return "pack 是包 id, 或 null 不套包";
  return { type: "default", kind: b.kind as AvatarKind, pack: b.pack as string | null };
}

function packBody(raw: unknown, id?: string): AvatarChange | string {
  const b = obj(raw);
  if (!b) return "请求体必须是 JSON 对象";
  const body: AvatarPackPatch = {};
  if (b.name !== undefined) body.name = String(b.name);
  if (b.for !== undefined) body.for = b.for as AvatarPackPatch["for"];
  if (b.items !== undefined) {
    if (!Array.isArray(b.items)) return "items 是图 id 数组";
    body.items = b.items as string[];
  }
  if (!id && (body.name === undefined || body.items === undefined)) return "新建要 name 与 items";
  return { type: "pack", ...(id ? { id } : {}), body };
}

type H = (c: ReqCtx, uid: string) => Promise<Response>;
const r = (method: string, path: string, h: H) =>
  route(method, path, ROOM, (c) => {
    const uid = personOf(c.core, c.who);
    return uid ? h(c, uid) : fail(403, ERR_FORBIDDEN, CODE_FORBIDDEN);
  });

export const AVATAR_ROUTES: Route[] = [
  r(GET, PATH_AVATAR_STATE, state),
  r(PUT, PATH_AVATAR_REF, async (c, uid) => change(c, uid, refBody(await readJson(c.req)))),
  r(PUT, PATH_AVATAR_DEFAULTS, async (c, uid) => change(c, uid, defaultsBody(await readJson(c.req)))),
  r(POST, PATH_AVATAR_PACKS, async (c, uid) => change(c, uid, packBody(await readJson(c.req)))),
  r(PATCH, PATH_AVATAR_PACK, async (c, uid) => change(c, uid, packBody(await readJson(c.req), pathParam(c.params, 0)))),
  r(DELETE, PATH_AVATAR_PACK, async (c, uid) => change(c, uid, { type: "pack", id: pathParam(c.params, 0), body: null })),
  r(POST, PATH_AVATAR_LOCAL, async (c, uid) => change(c, uid, refBody(await readJson(c.req), true))),
];
