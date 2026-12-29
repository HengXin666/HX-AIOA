import {
  AVATAR_PACK_ITEMS_MAX,
  AVATAR_PACK_NAME_MAX,
  CHAT_SYNC_AVATARS,
  MASCOT_PACK,
  USER_PACK_PREFIX,
  builtinAsset,
  parseHolder,
  type AvatarPack,
  type AvatarPackFor,
  type AvatarRef,
  type ChatSyncFrame,
  type CtxGrant,
} from "@hx-aioa/protocol";
import { aop } from "../aop/run";
import { syncChat } from "../chat-sync";
import type { Core } from "../core";
import { ctxRooms } from "../ctx/access";
import { grantProfile } from "../ctx/grant-points";
import { AVATAR_IMG_RE, ERR_AVATAR_FORBIDDEN, ERR_AVATAR_IMG, SETTING_AVATAR_DEFAULTS, SETTING_CA_FACES } from "./constants";
import { avatarPacks, type AvatarChange, type AvatarSetOut } from "./points";
import { newPackId } from "./store";

const FORS: readonly AvatarPackFor[] = ["any", "agent", "gateway"];
const no = (status: number, reason: string): AvatarSetOut => ({ ok: false, status, reason });
const OK: AvatarSetOut = { ok: true };
const grantOf = (core: Core, holder: string): CtxGrant | null => (holder.startsWith("grant:") ? core.ctx?.store?.grant?.(holder.slice("grant:".length)) ?? null : null);

/** 切点 avatar.set: 改头像 / 默认包 / 用户包的唯一入口; core 判权限后写库, 双写老字段, 推同步帧。 */
export const setAvatar = (core: Core, by: string, owner: boolean, change: AvatarChange) => aop.run(core, "avatar.set", { by, owner, change }, (y) => applyChange(core, y.by, y.owner, y.change));

async function applyChange(core: Core, by: string, owner: boolean, c: AvatarChange): Promise<AvatarSetOut> {
  const s = core.avatars;
  if (!s) return no(503, "头像表没有就绪");
  if (c.type === "ref") return setRef(core, by, owner, c);
  if (!owner) return no(403, ERR_AVATAR_FORBIDDEN);
  if (c.type === "default") {
    if (c.pack !== null && !(await avatarPacks(core, by)).packs.some((p) => p.id === c.pack)) return no(400, "没有这个头像包");
    const cur = ((await core.config.settings())[SETTING_AVATAR_DEFAULTS] ?? {}) as Record<string, string | null>;
    const r = await core.config.patchSettings({ [SETTING_AVATAR_DEFAULTS]: { ...cur, [c.kind]: c.pack } });
    if (typeof r === "string") return no(400, r);
    notify(core, null);
    return OK;
  }
  return setPack(core, c);
}

async function setRef(core: Core, by: string, owner: boolean, c: Extract<AvatarChange, { type: "ref" }>): Promise<AvatarSetOut> {
  const s = core.avatars!;
  if (!parseHolder(c.holder)) return no(400, "holder 写法不对");
  const g = grantOf(core, c.holder);
  const mine = !!g && (await grantProfile(core, { grant: g, by })).editable;
  if (!owner && !mine) return no(403, ERR_AVATAR_FORBIDDEN);
  if (c.local) {
    // 第 4 步本机看板娘: 只收账号还没行的, 先报的设备算数
    if (!owner || !c.holder.startsWith("acct:")) return no(403, ERR_AVATAR_FORBIDDEN);
    if (!c.ref || !("pack" in c.ref) || c.ref.pack !== MASCOT_PACK || builtinAsset(c.ref.item)?.dir !== "mascot") return no(400, "只收内置看板娘 mascot/NN");
    if (s.get(c.holder)) return OK;
  }
  if (c.ref) {
    const bad = await checkRef(core, by, c.ref);
    if (bad) return no(400, bad);
    s.put(c.holder, c.ref, by);
  } else s.del(c.holder);
  await legacyWrite(core, c.holder, c.ref, g);
  notify(core, c.holder, g);
  return OK;
}

async function checkRef(core: Core, uid: string, r: AvatarRef): Promise<string | null> {
  if ("photo" in r) return AVATAR_IMG_RE.test(r.photo) && core.chats.avatar(r.photo) ? null : ERR_AVATAR_IMG;
  if ("seed" in r) return r.seed.length <= 128 ? null : "种子太长";
  const p = (await avatarPacks(core, uid)).packs.find((x) => x.id === r.pack);
  return p?.items.includes(r.item) ? null : "包里没有这张图";
}

/** 双写老字段一个版本 (#30295 第 5 节): 图写回原处; 包引用与种子老字段表达不了, 清掉原处的图, 老客户端画兜底。 */
async function legacyWrite(core: Core, holder: string, ref: AvatarRef | null, g: CtxGrant | null): Promise<void> {
  const photo = ref && "photo" in ref ? ref.photo : undefined;
  if (g) {
    if (g.avatar === photo) return;
    const next = { ...g };
    if (photo) next.avatar = photo;
    else delete next.avatar;
    core.ctx.store.update(next);
  } else if (holder.startsWith("src:")) {
    const sid = holder.slice("src:".length);
    if (core.pipeline.senders?.get(sid)?.avatar !== photo) core.pipeline.senders?.patch(sid, { avatar: photo ?? null });
  } else if (holder.startsWith("acct:")) {
    const id = holder.slice(holder.indexOf("/") + 1);
    const cur = ((await core.config.settings())[SETTING_CA_FACES] ?? {}) as Record<string, string>;
    if (cur[id] === photo) return;
    const next = { ...cur };
    if (photo) next[id] = photo;
    else delete next[id];
    const r = await core.config.patchSettings({ [SETTING_CA_FACES]: next });
    if (typeof r !== "string") core.sockets.toV1Clients({ t: "settings", settings: r });
  }
}

async function setPack(core: Core, c: Extract<AvatarChange, { type: "pack" }>): Promise<AvatarSetOut> {
  const s = core.avatars!;
  const cur = c.id ? s.userPacks().find((p) => p.id === c.id) : undefined;
  if (c.id && (!c.id.startsWith(USER_PACK_PREFIX) || !cur)) return no(404, "没有这个用户包 (内置包与插件包只读)");
  if (!c.body) {
    s.dropPack(c.id!);
    notify(core, null);
    return OK;
  }
  const name = c.body.name === undefined ? cur?.name : c.body.name.trim();
  if (!name || name.length > AVATAR_PACK_NAME_MAX) return no(400, `包名 1 到 ${AVATAR_PACK_NAME_MAX} 字`);
  const pfor = c.body.for ?? cur?.for ?? "any";
  if (!FORS.includes(pfor)) return no(400, "for 是 any / agent / gateway");
  const items = c.body.items ?? cur?.items ?? [];
  if (!Array.isArray(items) || items.length > AVATAR_PACK_ITEMS_MAX || new Set(items).size !== items.length) return no(400, `图最多 ${AVATAR_PACK_ITEMS_MAX} 张, 不重复`);
  const old = new Set(cur?.items ?? []);
  if (!items.every((i) => typeof i === "string" && AVATAR_IMG_RE.test(i) && (old.has(i) || core.chats.avatar(i)))) return no(400, `${ERR_AVATAR_IMG} (items 是上传头像得到的 id)`);
  const pack: AvatarPack = s.savePack(cur?.id ?? newPackId(), { name, for: pfor, items, at: cur?.at ?? Date.now() });
  notify(core, null);
  return { ok: true, pack };
}

/** 改动后发 chat_sync avatars; 涉及的在读名单, senders 照现有同步重取。holder 为 null 是包或默认变了, 人人可能变脸。 */
function notify(core: Core, holder: string | null, g?: CtxGrant | null): void {
  core.sockets.toAllClients({ t: "chat_sync", topic: CHAT_SYNC_AVATARS } satisfies ChatSyncFrame);
  const live = core.ctx?.store?.live?.() ?? [];
  const grants = holder === null ? live : g ? [g] : holder.startsWith("acct:") ? live.filter((x) => x.target?.accountId && `acct:${x.target.gateway}/${x.target.accountId}` === holder) : [];
  const rooms = new Set(grants.flatMap((x) => ctxRooms(core, x)));
  if (holder === null || holder.startsWith("src:") || holder.startsWith("acct:")) {
    core.sockets.toAllClients({ t: "chat_sync", topic: "senders" } satisfies ChatSyncFrame);
    const sid = holder?.startsWith("src:") ? holder.slice("src:".length) : null;
    for (const ch of core.chats.chats()) if (ch.agents?.some((a) => holder === null || a.sourceId === sid || (a.target?.accountId && `acct:${a.target.gateway}/${a.target.accountId}` === holder))) rooms.add(ch.channel);
  }
  for (const ch of rooms) syncChat(core, ch, { bots: true });
}

