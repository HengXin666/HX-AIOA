import { fnv32 } from "./agent-face";

// 头像统一 (#2123, 数据方案见议题 #29355 #30295, Heng_Xin 定 A: 统一成群里那张)
// 谁的头像 (holder) 指向哪里 (AvatarRef) 只存服务端一张表; 服务端按 avatar.resolve 算好画哪张 (AvatarShown) 下发, 两端只画, 不再各算哈希。

// ---- 谁的头像 ----
// acct:<网关>/<账号 id> 云网关账号 (主记录); grant:<令牌 id> 接入 Agent; src:<sourceId> 定时巡群 Agent 与系统发送者
export type AvatarHolder = `acct:${string}` | `grant:${string}` | `src:${string}`;
export type AvatarKind = "agent" | "gateway" | "sender";
export const acctHolder = (gateway: string, accountId: string): AvatarHolder => `acct:${gateway}/${accountId}`;
export const grantHolder = (grantId: string): AvatarHolder => `grant:${grantId}`;
export const srcHolder = (sourceId: string): AvatarHolder => `src:${sourceId}`;
export function parseHolder(v: unknown): AvatarHolder | null {
  if (typeof v !== "string") return null;
  if (/^acct:[^/\s]+\/\S+$/.test(v) || /^grant:\S+$/.test(v) || /^src:\S+$/.test(v)) return v as AvatarHolder;
  return null;
}

// ---- 指向哪里 ----
// photo: 上传的图 id (GET /avatars/{id}); pack + item: 从包里选的一张, item 是稳定 id (用户包与插件包是图 id, 内置包是文件名 anime/07, 删图调序不错位);
// seed: 自动, 在内置二次元包的前 span 张里按种子哈希选 (迁移来的令牌种子, 画出来与迁移前同一张)
export type AvatarRef = { photo: string } | { pack: string; item: string } | { seed: string; span?: number };

export function parseRef(v: unknown): AvatarRef | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (typeof o.photo === "string" && o.photo) return { photo: o.photo };
  if (typeof o.pack === "string" && typeof o.item === "string" && o.pack && o.item) return { pack: o.pack, item: o.item };
  if (typeof o.seed === "string" && o.seed) return typeof o.span === "number" && o.span > 0 ? { seed: o.seed, span: o.span } : { seed: o.seed };
  return null;
}

// ---- 头像包 ----
// builtin 随协议发布 (只读, 记死 hashSpan: 以后加图只能手选, 不进哈希范围, 没设头像的对象一张不变); user 主人传的 (avatar_pack 表); plugin 插件清单顶层 avatarPacks (plugin-show.ts PluginAvatarPack)
export type AvatarPackSource = "builtin" | "user" | "plugin";
export type AvatarPackFor = "any" | "agent" | "gateway";
export type AvatarPack = { id: string; name: string; source: AvatarPackSource; for: AvatarPackFor; items: string[]; hashSpan?: number; at?: number; plugin?: string };

// 插件包的图 id (#2123 P4): pa~<插件 id>~<assets/ 下的文件名>; 两端照旧 GET /avatars/{id}, 服务端认出前缀走插件图代理
export const PLUGIN_AVATAR_PREFIX = "pa~";
const PLUGIN_AVATAR_RE = /^pa~([a-z0-9][\w.-]{0,79})~([\w-][\w.-]{0,63}\.(?:png|webp))$/;
export const pluginAvatarId = (plugin: string, path: string): string => `${PLUGIN_AVATAR_PREFIX}${plugin}~${path.replace(/^assets\//, "")}`;
/** 插件包图 id -> 插件与 assets/ 路径; 不是这种 id 给 null。 */
export function parsePluginAvatarId(id: string): { plugin: string; path: string } | null {
  const m = PLUGIN_AVATAR_RE.exec(id);
  return m && !id.includes("..") ? { plugin: m[1]!, path: `assets/${m[2]}` } : null;
}

const nn = (i: number) => String(i + 1).padStart(2, "0");
export const ANIME_PACK = "builtin.anime";
export const MASCOT_PACK = "builtin.mascot";
export const ANIME_SPAN = 61;
export const MASCOT_SPAN = 12;
export const BUILTIN_PACKS: readonly AvatarPack[] = [
  { id: ANIME_PACK, name: "二次元", source: "builtin", for: "agent", items: Array.from({ length: ANIME_SPAN }, (_, i) => `anime/${nn(i)}`), hashSpan: ANIME_SPAN },
  { id: MASCOT_PACK, name: "看板娘", source: "builtin", for: "gateway", items: Array.from({ length: MASCOT_SPAN }, (_, i) => `mascot/${nn(i)}`), hashSpan: MASCOT_SPAN },
];
export const USER_PACK_PREFIX = "user.";
export const AVATAR_PACK_NAME_MAX = 20;
export const AVATAR_PACK_ITEMS_MAX = 200;

// 内置图的文件名 -> 两端资源: Web ui/kit/<dir>/NN.webp, 安卓 anime_avatar_NN / mascot_NN; 认不出返回 null
export function builtinAsset(item: string): { dir: "anime" | "mascot"; index: number } | null {
  const m = /^(anime|mascot)\/(\d{2})$/.exec(item);
  if (!m) return null;
  const index = Number(m[2]) - 1;
  const n = m[1] === "anime" ? ANIME_SPAN : MASCOT_SPAN;
  return index >= 0 && index < n ? { dir: m[1] as "anime" | "mascot", index } : null;
}

// ---- 没设头像时用哪个包 (切点 avatar.default 的 core) ----
// null 是不套包: 系统发送者画来源图形, 认得品牌的 Agent 画品牌
export type AvatarDefaults = Record<AvatarKind, string | null>;
export const AVATAR_DEFAULTS: AvatarDefaults = { agent: ANIME_PACK, gateway: MASCOT_PACK, sender: null };

// ---- 画哪张 (服务端算好下发) ----
// img: 图 id; builtin: 内置文件名; 都没有: 交回两端原有兜底 (品牌, 来源图形, 人形)
export type AvatarShown = { img: string } | { builtin: string } | Record<string, never>;
// 从哪来, 设置页 "谁在用" 照它写: own 自己设的, follow 跟着网关账号, default 没设按默认包
export type AvatarFrom = { via: "own" | "follow" | "default"; pack?: string; item?: string; photo?: boolean };

export type ResolveInput = {
  /** 自己那行 */
  own?: AvatarRef | null;
  /** 接了网关账号的 Agent: 账号那行 (统一规则: 没有自己那行就跟账号) */
  follow?: AvatarRef | null;
  kind: AvatarKind;
  /** 没设时按它哈希: 账号是 账号 id, 令牌是 faceSeed 或令牌 id, 来源是 sourceId */
  key: string;
  defaults: AvatarDefaults;
  packs: readonly AvatarPack[];
};

function pickRef(ref: AvatarRef, packs: readonly AvatarPack[]): { shown: AvatarShown; pack?: string; item?: string; photo?: boolean } | null {
  if ("photo" in ref) return { shown: { img: ref.photo }, photo: true };
  if ("seed" in ref) {
    const anime = packs.find((p) => p.id === ANIME_PACK) ?? BUILTIN_PACKS[0]!;
    const span = Math.min(ref.span ?? anime.hashSpan ?? anime.items.length, anime.items.length);
    const item = anime.items[fnv32(ref.seed) % span]!;
    return { shown: { builtin: item }, pack: anime.id, item };
  }
  const p = packs.find((x) => x.id === ref.pack);
  if (!p || !p.items.includes(ref.item)) return null;
  return { shown: p.source === "builtin" ? { builtin: ref.item } : { img: ref.item }, pack: p.id, item: ref.item };
}

/** 切点 avatar.resolve 的 core: 自己那行 > 跟到的账号 > 默认包按 key 在 hashSpan 里取 > 空 (两端兜底)。指向的包或图没了就往下落, 不报错。 */
export function resolveAvatar(i: ResolveInput): { shown: AvatarShown; from: AvatarFrom } {
  for (const [ref, via] of [[i.own, "own"], [i.follow, "follow"]] as const) {
    if (!ref) continue;
    const r = pickRef(ref, i.packs);
    if (r) return { shown: r.shown, from: { via, ...(r.pack ? { pack: r.pack } : {}), ...(r.item ? { item: r.item } : {}), ...(r.photo ? { photo: true } : {}) } };
  }
  const pid = i.defaults[i.kind];
  const p = pid ? i.packs.find((x) => x.id === pid) : undefined;
  if (!p || !p.items.length) return { shown: {}, from: { via: "default" } };
  const span = Math.min(p.hashSpan ?? p.items.length, p.items.length);
  const item = p.items[fnv32(i.key) % span]!;
  return { shown: p.source === "builtin" ? { builtin: item } : { img: item }, from: { via: "default", pack: p.id, item } };
}

// ---- 迁移 (adoptAvatarRefs 的纯逻辑, 服务端每步幂等调用; 样例 protocol/fixtures/avatar-ref/) ----
export type LegacyGrant = { id: string; avatar?: string; faceSeed?: string; target?: { gateway: string; accountId?: string } };
export type LegacySender = { sourceId: string; avatar?: string; target?: { gateway: string; accountId?: string } };
export type LegacyState = {
  grants: LegacyGrant[];
  senders: LegacySender[];
  /** 账号设置 caFaces 的裸 accountId -> 图 id */
  caFaces: Record<string, string>;
  /** 第 2 步要问网关: 网关 -> 它现在列出的账号 id; 缺一个网关就是离线, caFaces 不打完成标记 */
  gatewayAccounts?: Record<string, string[]>;
  /** 第 4 步: 主人设备上报的本机看板娘 holder -> mascot/NN */
  localMascots?: Record<string, string>;
  /** 已打的完成标记 (服务端存 migrations 表): base 第 1 步, ca 第 2 与 3 步; 打过的步骤不再跑, 免得用户后来改过的头像被旧字段盖回 */
  done?: { base?: boolean; ca?: boolean };
};
export type AvatarRows = Record<string, AvatarRef>;
export type MigrateResult = { rows: AvatarRows; baseDone: true; caDone: boolean; conflicts: string[] };

const same = (a?: AvatarRef, b?: AvatarRef) => !!a && !!b && JSON.stringify(a) === JSON.stringify(b);

/**
 * 四步迁移 (#30295 第 4 节, 定 A): 1 令牌与来源的图和种子各成自己那行; 2 caFaces 按网关账号列表落到 acct:网关/账号;
 * 3 合并同一账号: 账号有图时同图的 grant 行删掉跟账号, 不同留作覆盖; 账号没图时挂着的 grant 全同一个就提到账号上 (A: 种子也提, 网关列表改画群里那张), 各不相同记冲突;
 * 4 本机看板娘只在账号还没行时收。已有的行一律不动, 跑两次结果相同。
 */
export function migrateAvatars(prev: AvatarRows, s: LegacyState): MigrateResult {
  const rows: AvatarRows = { ...prev };
  const put = (h: string, r: AvatarRef | null) => {
    if (r && !(h in rows)) rows[h] = r;
  };
  if (!s.done?.base) {
    for (const g of s.grants) put(grantHolder(g.id), g.avatar ? { photo: g.avatar } : g.faceSeed ? { seed: g.faceSeed, span: ANIME_SPAN } : null);
    for (const x of s.senders) put(srcHolder(x.sourceId), x.avatar ? { photo: x.avatar } : null);
  }
  if (s.done?.ca) return { rows: local(rows, s), baseDone: true, caDone: true, conflicts: [] };

  let caDone = true;
  for (const [acct, img] of Object.entries(s.caFaces)) {
    const gws = s.gatewayAccounts ? Object.entries(s.gatewayAccounts).filter(([, ids]) => ids.includes(acct)).map(([g]) => g) : [];
    if (!gws.length) {
      caDone = false;
      continue;
    }
    for (const g of gws) put(acctHolder(g, acct), { photo: img });
  }

  const conflicts: string[] = [];
  if (caDone) {
    const byAcct = new Map<string, string[]>();
    for (const g of s.grants) if (g.target?.accountId) byAcct.set(acctHolder(g.target.gateway, g.target.accountId), [...(byAcct.get(acctHolder(g.target.gateway, g.target.accountId)) ?? []), grantHolder(g.id)]);
    for (const x of s.senders) if (x.target?.accountId) byAcct.set(acctHolder(x.target.gateway, x.target.accountId), [...(byAcct.get(acctHolder(x.target.gateway, x.target.accountId)) ?? []), srcHolder(x.sourceId)]);
    for (const [acct, hs] of byAcct) {
      const own = hs.filter((h) => h in rows);
      if (acct in rows) {
        for (const h of own) if (same(rows[h], rows[acct])) delete rows[h];
        continue;
      }
      if (!own.length) continue;
      const first = rows[own[0]!]!;
      if (own.every((h) => same(rows[h], first))) {
        rows[acct] = first;
        for (const h of own) delete rows[h];
      } else conflicts.push(acct);
    }
  }
  return { rows: local(rows, s), baseDone: true, caDone, conflicts };
}

// 第 4 步: 账号还没行才收, 先报的设备算数
function local(rows: AvatarRows, s: LegacyState): AvatarRows {
  for (const [h, item] of Object.entries(s.localMascots ?? {})) if (!(h in rows) && parseHolder(h)?.startsWith("acct:") && builtinAsset(item)?.dir === "mascot") rows[h] = { pack: MASCOT_PACK, item };
  return rows;
}

// ---- 接口 (都要主人登录; 成员只读 state) ----
export const PATH_AVATAR_STATE = "/api/v1/avatar-state";
export const PATH_AVATAR_REF = "/api/v1/avatar-state/ref";
export const PATH_AVATAR_DEFAULTS = "/api/v1/avatar-state/defaults";
export const PATH_AVATAR_PACKS = "/api/v1/avatar-state/packs";
export const PATH_AVATAR_PACK = "/api/v1/avatar-state/packs/{id}";
export const PATH_AVATAR_LOCAL = "/api/v1/avatar-state/local";
// chat_sync 的 topic: 有人改了头像 / 包 / 默认, 两端重取 state 与在读
export const CHAT_SYNC_AVATARS = "avatars";

/** 设置页 "谁在用" 的一行: 服务端列出本 Hub 所有接入 Agent, 网关账号, 定时巡群与系统发送者 */
export type AvatarHolderRow = { holder: AvatarHolder; kind: AvatarKind; name: string; where?: string; follows?: AvatarHolder; ref?: AvatarRef; shown: AvatarShown; from: AvatarFrom };
export type AvatarState = { packs: AvatarPack[]; defaults: AvatarDefaults; holders: AvatarHolderRow[]; conflicts: AvatarHolder[]; canEdit: boolean };
/** PUT ref: ref 为 null 是恢复默认 (删自己那行); 改 grant/src 时 follow 为 true 是回到跟账号 */
export type AvatarRefPut = { holder: AvatarHolder; ref: AvatarRef | null };
export type AvatarDefaultsPut = { kind: AvatarKind; pack: string | null };
export type AvatarPackPost = { name: string; for: AvatarPackFor; items: string[] };
export type AvatarPackPatch = { name?: string; for?: AvatarPackFor; items?: string[] };
export type AvatarLocalPost = { holder: AvatarHolder; item: string };

// ---- 切点 (登记在 aop-points-avatar.ts) ----
export const POINT_AVATAR_RESOLVE = "avatar.resolve";
export const POINT_AVATAR_PACKS = "avatar.packs";
export const POINT_AVATAR_SET = "avatar.set";
export const POINT_AVATAR_DEFAULT = "avatar.default";
export const POINT_UI_SETTINGS_AVATARS = "ui.settings.avatars";
