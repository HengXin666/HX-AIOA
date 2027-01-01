import {
  AVATAR_DEFAULTS,
  BUILTIN_PACKS,
  acctHolder,
  ctxSourceId,
  grantHolder,
  resolveAvatar,
  srcHolder,
  type AgentFace,
  type AvatarDefaults,
  type AvatarFrom,
  type AvatarHolder,
  type AvatarKind,
  type AvatarPack,
  type AvatarPackPatch,
  type AvatarRef,
  type AvatarShown,
  type CtxGrant,
  type CtxGrantTarget,
  type ResolveInput,
  type PluginAvatarPack,
  avatarPacksError,
  pluginAvatarId,
} from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import type { Core } from "../core";
import { SETTING_AVATAR_DEFAULTS } from "./constants";

// 头像统一的服务端切点 (#2123, 契约在协议 aop-points-avatar.ts): 业务代码只经这里的 aop.run 调, 默认实现是最里层的 core:
export type AvatarChange =
  | { type: "ref"; holder: AvatarHolder; ref: AvatarRef | null; local?: boolean }
  | { type: "default"; kind: AvatarKind; pack: string | null }
  | { type: "pack"; id?: string; body: AvatarPackPatch | null };
export type AvatarSetOut = { ok: boolean; status?: number; reason?: string; pack?: AvatarPack };
export type AvatarPoints = {
  "avatar.resolve": { in: ResolveInput & { holder: AvatarHolder; follows?: AvatarHolder; brand?: boolean }; out: { shown: AvatarShown; from: AvatarFrom } };
  "avatar.packs": { in: { uid?: string }; out: { packs: AvatarPack[] } };
  "avatar.default": { in: { kind: AvatarKind }; out: { pack: string | null } };
  "avatar.set": { in: { by: string; owner: boolean; change: AvatarChange }; out: AvatarSetOut };
};

const KINDS: readonly AvatarKind[] = ["agent", "gateway", "sender"];

/** 已启用插件清单顶层 avatarPacks (#2123 P4, 格式见协议 plugin-show.ts): 包 id 是 <插件>/<包>, 每张图映射成图 id pa~<插件>~<文件>; 格式不对的包跳过。 */
function pluginPacks(core: Core): AvatarPack[] {
  const k = core.kernel;
  if (!k?.list) return [];
  return k.list().flatMap((p) => {
    const raw = (k.get(p.id)?.manifest as { avatarPacks?: unknown } | undefined)?.avatarPacks;
    if (raw === undefined || avatarPacksError(raw)) return [];
    return (raw as PluginAvatarPack[]).map((x) => ({ id: `${p.id}/${x.id}`, name: x.name, source: "plugin" as const, plugin: p.id, for: x.for ?? "any", items: x.items.map((i) => pluginAvatarId(p.id, i)) }));
  });
}

/** 切点 avatar.packs: core 是内置包 + 主人传的用户包 + 插件清单里的包。 */
export const avatarPacks = (core: Core, uid?: string) =>
  aop.run(core, "avatar.packs", uid ? { uid } : {}, async () => ({ packs: [...BUILTIN_PACKS, ...(core.avatars?.userPacks() ?? []), ...pluginPacks(core)] }));

/** 切点 avatar.default: core 读主人设置 avatarDefaults, 没设用协议 AVATAR_DEFAULTS。 */
export const avatarDefault = (core: Core, kind: AvatarKind) =>
  aop.run(core, "avatar.default", { kind }, async (y) => {
    const s = (await core.config?.settings?.())?.[SETTING_AVATAR_DEFAULTS] as Partial<AvatarDefaults> | undefined;
    return { pack: s && (typeof s[y.kind] === "string" || s[y.kind] === null) ? (s[y.kind] as string | null) : AVATAR_DEFAULTS[y.kind] };
  });

export type AvatarCtx = { defaults: AvatarDefaults; packs: AvatarPack[] };
/** 一次请求取一次包与默认, 逐个对象解析时复用。 */
export async function avatarCtx(core: Core, uid?: string): Promise<AvatarCtx> {
  const [{ packs }, ...ds] = await Promise.all([avatarPacks(core, uid), ...KINDS.map((k) => avatarDefault(core, k))]);
  return { packs, defaults: Object.fromEntries(KINDS.map((k, i) => [k, ds[i]!.pack])) as AvatarDefaults };
}

/** 切点 avatar.resolve: core 是协议 resolveAvatar; 落到默认包而它认得品牌时给空 (两端画品牌)。 */
export const resolveShown = (core: Core, x: AvatarPoints["avatar.resolve"]["in"]) =>
  aop.run(core, "avatar.resolve", x, async (y) => {
    const r = resolveAvatar(y);
    return r.from.via === "default" && y.brand ? { shown: {}, from: { via: "default" as const } } : r;
  });

export type Look = { holder: AvatarHolder; kind: AvatarKind; key: string; follows?: AvatarHolder; brand?: boolean };
const follows = (t?: CtxGrantTarget | null): AvatarHolder | undefined => (t?.accountId ? acctHolder(t.gateway, t.accountId) : undefined);
export const grantLook = (g: Pick<CtxGrant, "id" | "faceSeed" | "target">, brand?: boolean): Look => ({ holder: grantHolder(g.id), kind: "agent", key: g.faceSeed || ctxSourceId(g.id), ...(follows(g.target) ? { follows: follows(g.target) } : {}), ...(brand ? { brand } : {}) });
export const srcLook = (sid: string, agent: boolean, target?: CtxGrantTarget | null): Look => ({ holder: srcHolder(sid), kind: agent ? "agent" : "sender", key: sid, ...(follows(target) ? { follows: follows(target) } : {}) });
export const acctLook = (gateway: string, accountId: string): Look => ({ holder: acctHolder(gateway, accountId), kind: "gateway", key: accountId });

/** 解析一个对象: 没有头像表 (单测的假 Core) 时为 null, 调用方不加 shown。 */
export async function lookShown(core: Core, l: Look, c?: AvatarCtx): Promise<{ shown: AvatarShown; from: AvatarFrom; ref?: AvatarRef } | null> {
  const s = core.avatars;
  if (!s) return null;
  const ac = c ?? (await avatarCtx(core));
  const own = s.get(l.holder);
  const r = await resolveShown(core, { ...l, own, follow: l.follows ? s.get(l.follows) : null, defaults: ac.defaults, packs: ac.packs });
  return { ...r, ...(own ? { ref: own } : {}) };
}

/** 定时巡群来源接的网关账号: 来源所在群的 Agent 设置里记着。 */
export function sourceTarget(core: Core, sid: string): CtxGrantTarget | undefined {
  const ch = core.registry?.source?.(sid)?.channel;
  return (ch ? core.chats.chat(ch)?.agents?.find((a) => a.sourceId === sid)?.target : undefined) ?? undefined;
}

/** agent.face 的 core 补上 shown: 外接令牌按令牌那行, 定时巡群按来源那行, 都跟接到的网关账号; 认得品牌的落到默认包时不给图。 */
export async function withShown(core: Core, y: { grant?: CtxGrant; sourceId?: string }, face: AgentFace): Promise<AgentFace> {
  const brand = !!face.product;
  const l = y.grant ? grantLook(y.grant, brand) : y.sourceId ? { ...srcLook(y.sourceId, true, sourceTarget(core, y.sourceId)), ...(brand ? { brand } : {}) } : null;
  const r = l ? await lookShown(core, l) : null;
  return r ? { ...face, shown: r.shown } : face;
}

// 一次要解析超过这么多个对象 (发送者列表, 网关账号列表) 就先整读头像表一次, 少于它逐个主键点读 (#2598)
const BULK_MIN = 8;
/** 批量解析前: 对象多就整读一次头像表, 之后点读走内存。 */
export const warmAvatars = (core: Core, n: number): void => void (n > BULK_MIN && core.avatars?.all());

/** 发送者列表补上 shown (#2123): Agent 来源按来源那行跟账号, 系统发送者按 sender 默认包 (core 不套包, 两端画来源图形)。 */
export async function sendersShown<T extends { sid: string; agent?: boolean; gone?: boolean }>(core: Core, list: T[]): Promise<(T & { shown?: AvatarShown })[]> {
  if (!core.avatars) return list;
  warmAvatars(core, list.length);
  const ac = await avatarCtx(core);
  return Promise.all(list.map(async (m) => ({ ...m, shown: (await lookShown(core, srcLook(m.sid, !!m.agent, m.agent ? sourceTarget(core, m.sid) : undefined), ac))!.shown })));
}
