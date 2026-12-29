import { CAP_AGENT_GATEWAY, migrateAvatars, type AvatarRef, type CtxGrantTarget, type LegacyGrant, type LegacySender, type LegacyState } from "@hx-aioa/protocol";
import type { Core } from "../core";
import { markDone } from "../migrations";
import { capOf } from "../plugins/caps";
import { hasTable } from "../schema";
import { AVATAR_REF_CA_DONE_KEY, AVATAR_REF_DONE_KEY, BY_MIGRATE, GATEWAY_ASK_MS, SETTING_AVATAR_CONFLICTS, SETTING_CA_FACES } from "./constants";
import { avatarSchema, type AvatarStore } from "./store";

// 头像旧数据迁移 (#2123, 数据方案 #30295 第 4 节, Heng_Xin 定 A): 纯逻辑在协议 migrateAvatars, 这里只组装输入与落库; 每步幂等, 打过标记的步骤不再跑

type GatewaySvc = { list(): Promise<{ id: string }[]>; workspace(id: string): Promise<{ accounts: { id: string }[]; agents: { accountId?: string }[] }> };
type GatewayHub = { of(uid: string): GatewaySvc };

function legacyGrants(sql: SqlStorage): LegacyGrant[] {
  if (!hasTable(sql, "ctx_grant")) return [];
  return sql.exec<{ id: string; body: string }>("SELECT id, body FROM ctx_grant").toArray().flatMap((r) => {
    try {
      const b = JSON.parse(r.body) as { avatar?: unknown; faceSeed?: unknown; target?: CtxGrantTarget | null };
      return [{ id: r.id, ...(typeof b.avatar === "string" && b.avatar ? { avatar: b.avatar } : {}), ...(typeof b.faceSeed === "string" && b.faceSeed ? { faceSeed: b.faceSeed } : {}), ...(b.target?.gateway ? { target: { gateway: b.target.gateway, ...(b.target.accountId ? { accountId: b.target.accountId } : {}) } } : {}) }];
    } catch {
      return [];
    }
  });
}

function legacySenders(core: Core): LegacySender[] {
  const targets = new Map<string, CtxGrantTarget>();
  for (const ch of core.chats.chats()) for (const a of ch.agents ?? []) if (a.target?.gateway) targets.set(a.sourceId, a.target);
  return (core.pipeline?.senders?.list() ?? []).map((m) => {
    const t = targets.get(m.sid);
    return { sourceId: m.sid, ...(m.avatar ? { avatar: m.avatar } : {}), ...(t ? { target: { gateway: t.gateway, ...(t.accountId ? { accountId: t.accountId } : {}) } } : {}) };
  });
}

async function caFaces(core: Core): Promise<Record<string, string>> {
  const raw = (await core.config?.settings?.())?.[SETTING_CA_FACES];
  return raw && typeof raw === "object" ? Object.fromEntries(Object.entries(raw as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string" && !!e[1])) : {};
}

const plain = (m: ReadonlyMap<string, { ref: AvatarRef }>): Record<string, AvatarRef> => Object.fromEntries([...m].map(([h, r]) => [h, r.ref]));

/** 第 1 步 avatar_ref_v1 (纯本库, 启动时做完): 令牌的图与种子, 来源的图各成自己那行; 目标行已有就不动。 */
export async function adoptAvatarBase(core: Core, sql: SqlStorage, s: AvatarStore): Promise<void> {
  avatarSchema(sql);
  const out = migrateAvatars(plain(s.all()), { grants: legacyGrants(sql), senders: legacySenders(core), caFaces: {}, done: { ca: true } });
  for (const [h, r] of Object.entries(out.rows)) if (!s.row(h)) s.put(h, r, BY_MIGRATE);
  markDone(sql, AVATAR_REF_DONE_KEY);
}

/** 各网关现在列出的账号 id; 问不到 (离线, 超时) 的网关不在结果里, 协议据此不打完成标记。 */
export async function gatewayAccounts(core: Core, uids: string[]): Promise<Record<string, string[]>> {
  const hub = capOf<GatewayHub>(core, CAP_AGENT_GATEWAY);
  if (!hub) return {};
  const out: Record<string, string[]> = {};
  const within = <T>(p: Promise<T>) => Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error("超时")), GATEWAY_ASK_MS))]);
  for (const uid of uids) {
    const svc = hub.of(uid);
    const gws = await within(svc.list()).catch(() => [] as { id: string }[]);
    await Promise.all(
      gws.map(async (g) => {
        const ws = await within(svc.workspace(g.id)).catch(() => null);
        if (ws) out[g.id] = [...new Set([...ws.accounts.map((a) => a.id), ...ws.agents.flatMap((a) => (a.accountId ? [a.accountId] : []))])];
      }),
    );
  }
  return out;
}

/** 第 2 与 3 步 avatar_ref_ca_v1 (要问网关, 不卡启动): caFaces 落到 acct:网关/账号, 再合并同一账号; 网关没全对上就不打标记, 下次唤醒再试。 */
export async function adoptAvatarCa(core: Core, sql: SqlStorage, s: AvatarStore, ask = gatewayAccounts): Promise<boolean> {
  const faces = await caFaces(core);
  const grants = legacyGrants(sql);
  const uids = [...new Set([core.users.ownerId(), ...(hasTable(sql, "ctx_grant") ? sql.exec<{ uid: string }>("SELECT DISTINCT uid FROM ctx_grant").toArray().map((r) => r.uid) : [])])];
  const gatewayAccounts = Object.keys(faces).length ? await ask(core, uids) : {};
  const state: LegacyState = { grants, senders: legacySenders(core), caFaces: faces, gatewayAccounts, done: { base: true } };
  const out = migrateAvatars(plain(s.all()), state);
  s.replaceAll(out.rows, BY_MIGRATE);
  if (!out.caDone) return false;
  if (out.conflicts.length) await core.config.patchSettings({ [SETTING_AVATAR_CONFLICTS]: out.conflicts });
  markDone(sql, AVATAR_REF_CA_DONE_KEY);
  return true;
}

/** 接在 startup-migrations 末尾的两段: 第 1 步同步做完; 第 2 步不等 (问网关), 出错只记日志。 */
export function avatarMigrations(core: Core, sql: SqlStorage) {
  const s = () => core.avatars!;
  return [
    { keys: [AVATAR_REF_DONE_KEY], run: () => (core.avatars ? adoptAvatarBase(core, sql, s()) : undefined) },
    { keys: [AVATAR_REF_CA_DONE_KEY], run: () => void (core.avatars ? adoptAvatarCa(core, sql, s()) : Promise.resolve(false)).catch((e: unknown) => console.warn("头像迁移第 2 步失败, 下次唤醒再试:", e instanceof Error ? e.message : String(e))) },
  ];
}
