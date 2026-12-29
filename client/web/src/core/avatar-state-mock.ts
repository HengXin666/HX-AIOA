import {
  AVATAR_DEFAULTS,
  BUILTIN_PACKS,
  PATH_AVATAR,
  PATH_AVATAR_DEFAULTS,
  PATH_AVATAR_LOCAL,
  PATH_AVATAR_PACKS,
  PATH_AVATAR_REF,
  PATH_AVATAR_STATE,
  USER_PACK_PREFIX,
  acctHolder,
  grantHolder,
  migrateAvatars,
  parseHolder,
  parseRef,
  resolveAvatar,
  srcHolder,
  type AgentFace,
  type AvatarDefaults,
  type AvatarHolder,
  type AvatarHolderRow,
  type AvatarKind,
  type AvatarPack,
  type AvatarPackFor,
  type AvatarRef,
  type AvatarRows,
  type AvatarShown,
  type AvatarState,
  type LegacyState,
} from "@hx-aioa/protocol";

// 头像统一 (#2123) 的假服务端, 只给 harness 用 (设置 → 头像, 群里的 Agent, 云网关账号列表; 不进应用包):
// 照服务端做法用协议 migrateAvatars 把旧字段迁成 holder 表, 再逐个 resolveAvatar 算 shown; PUT ref / defaults, 包的增删改后整份重算回给客户端。
// 地址参数 &migrate=before|after 截迁移前后对照: before 是迁移前 (没有 holder 行, 群里 Agent 的在读不带 shown, 按老字段 seed 画二次元;
// 网关账号按账号 id 落到看板娘, 即老客户端本机 mascotOf(账号 id) 那张), after 是迁移后 (Hark 的种子提到网关账号上, 群里与网关列表同一张)。不带 migrate 同 after。

export const MOCK_GW = "gw";
export const MOCK_HARK_ACCT = "hark-01";
export const MOCK_HARK_GRANT = "hark-main";
/** Hark 主号接入群时生成的种子 (老字段 faceSeed), 群里一直按它画二次元 */
export const MOCK_HARK_SEED = "seed_hark_main";
export const MOCK_HARK_NAME = "Hark · 主号";

const CAT_URLS = [
  new URL("../ui/me/avatar-proto/cat-1.webp", import.meta.url).href,
  new URL("../ui/me/avatar-proto/cat-2.webp", import.meta.url).href,
  new URL("../ui/me/avatar-proto/cat-3.webp", import.meta.url).href,
  new URL("../ui/me/avatar-proto/cat-4.webp", import.meta.url).href,
  new URL("../ui/me/avatar-proto/cat-5.webp", import.meta.url).href,
  new URL("../ui/me/avatar-proto/cat-6.webp", import.meta.url).href,
  new URL("../ui/me/avatar-proto/cat-7.webp", import.meta.url).href,
  new URL("../ui/me/avatar-proto/cat-8.webp", import.meta.url).href,
];
const PIXEL_URLS = [
  new URL("../ui/me/avatar-proto/pixel-1.webp", import.meta.url).href,
  new URL("../ui/me/avatar-proto/pixel-2.webp", import.meta.url).href,
  new URL("../ui/me/avatar-proto/pixel-3.webp", import.meta.url).href,
  new URL("../ui/me/avatar-proto/pixel-4.webp", import.meta.url).href,
  new URL("../ui/me/avatar-proto/pixel-5.webp", import.meta.url).href,
  new URL("../ui/me/avatar-proto/pixel-6.webp", import.meta.url).href,
  new URL("../ui/me/avatar-proto/pixel-7.webp", import.meta.url).href,
  new URL("../ui/me/avatar-proto/pixel-8.webp", import.meta.url).href,
];
const CAT = CAT_URLS.map((_, i) => `pk_cat_${i + 1}`);
const PIXEL = PIXEL_URLS.map((_, i) => `pk_pixel_${i + 1}`);
const IMG = new Map<string, string>([...CAT.map((id, i) => [id, CAT_URLS[i]!] as const), ...PIXEL.map((id, i) => [id, PIXEL_URLS[i]!] as const)]);

const CATS_PACK = `${USER_PACK_PREFIX}cats`;
const PIXEL_PACK = "plugin.pixel";
const DAY = 86_400_000;

type Who = { holder: AvatarHolder; kind: AvatarKind; name: string; where?: string; key: string; follows?: AvatarHolder };

// gw: 网关 id, 默认 gw; 别的 harness 已有自己的网关 (如云 Agent 页的 abcd1234) 时按它建, 账号那行 acct:<网关>/<账号> 才对得上
function world(gw: string): { who: Who[]; legacy: LegacyState } {
  const HARK = acctHolder(gw, MOCK_HARK_ACCT);
  const SPARE = acctHolder(gw, "hark-02");
  const MUSE = acctHolder(gw, "muse-01");
  const who: Who[] = [
    { holder: HARK, kind: "gateway", name: MOCK_HARK_NAME, where: `网关 ${gw}`, key: MOCK_HARK_ACCT },
    { holder: SPARE, kind: "gateway", name: "Hark · 备用号", where: `网关 ${gw}`, key: "hark-02" },
    { holder: MUSE, kind: "gateway", name: "Muse · 评审号", where: `网关 ${gw}`, key: "muse-01" },
    { holder: grantHolder(MOCK_HARK_GRANT), kind: "agent", name: "Hark", where: "接 Hark · 主号 · HX-AIOA 群", key: MOCK_HARK_SEED, follows: HARK },
    { holder: grantHolder("xiaoxiang"), kind: "agent", name: "前端开发-小像", where: "接 Hark · 备用号", key: "seed_xiaoxiang", follows: SPARE },
    { holder: grantHolder("claude"), kind: "agent", name: "Claude Code", where: "本地 · 小明", key: "seed_claude" },
    { holder: grantHolder("muse-a"), kind: "agent", name: "评审-甲", where: "接 Muse · 评审号", key: "seed_muse_a", follows: MUSE },
    { holder: grantHolder("muse-b"), kind: "agent", name: "评审-乙", where: "接 Muse · 评审号", key: "seed_muse_b", follows: MUSE },
    { holder: srcHolder("agent:k_codex"), kind: "agent", name: "Codex 早报", where: "定时巡群", key: "agent:k_codex" },
    { holder: srcHolder("github"), kind: "sender", name: "GitHub", where: "系统发送者", key: "github" },
    { holder: srcHolder("mail"), kind: "sender", name: "邮件", where: "系统发送者", key: "mail" },
  ];

  // 老字段 (迁移输入): Hark 主号只有生成的种子, 小像传过一张图 (猫猫组第 3 张), 两个评审各传了不同的图 (迁移记冲突), 备用号在主人本机选过看板娘
  const legacy: LegacyState = {
    grants: [
      { id: MOCK_HARK_GRANT, faceSeed: MOCK_HARK_SEED, target: { gateway: gw, accountId: MOCK_HARK_ACCT } },
      { id: "xiaoxiang", avatar: CAT[2]!, target: { gateway: gw, accountId: "hark-02" } },
      { id: "claude", faceSeed: "seed_claude" },
      { id: "muse-a", avatar: PIXEL[3]!, target: { gateway: gw, accountId: "muse-01" } },
      { id: "muse-b", avatar: PIXEL[5]!, target: { gateway: gw, accountId: "muse-01" } },
    ],
    senders: [{ sourceId: "agent:k_codex" }, { sourceId: "github" }, { sourceId: "mail" }],
    caFaces: {},
    gatewayAccounts: { [gw]: [MOCK_HARK_ACCT, "hark-02", "muse-01"] },
    localMascots: { [SPARE]: "mascot/05" },
  };
  return { who, legacy };
}

// 迁移后主人又手动换过的: Claude Code 用插件包 像素风 第 2 张
const LATER: AvatarRows = { [grantHolder("claude")]: { pack: PIXEL_PACK, item: PIXEL[1]! } };

export type AvatarMockMode = "before" | "after";
export const avatarMockMode = (q: URLSearchParams = new URLSearchParams(location.search)): AvatarMockMode | null => {
  const m = q.get("migrate");
  return m === "before" || m === "after" ? m : null;
};

class AvatarMock {
  private packs: AvatarPack[];
  private defaults: AvatarDefaults = { ...AVATAR_DEFAULTS };
  private rows: AvatarRows;
  private conflicts: AvatarHolder[];
  private seq = 0;
  private who: Who[];

  constructor(
    readonly mode: AvatarMockMode,
    empty: boolean,
    gateway: string,
  ) {
    const w = world(gateway);
    this.who = w.who;
    const now = Date.now();
    this.packs = [
      ...BUILTIN_PACKS.map((p) => ({ ...p, items: [...p.items] })),
      ...(empty ? [] : [{ id: CATS_PACK, name: "猫猫组", source: "user" as const, for: "any" as const, items: [...CAT], at: now - 3 * DAY }]),
      { id: PIXEL_PACK, name: "像素风", source: "plugin", for: "any", items: [...PIXEL], plugin: "hengxin666.pixel-avatars" },
    ];
    if (mode === "before") {
      this.rows = {};
      this.conflicts = [];
    } else {
      const r = migrateAvatars({}, w.legacy);
      this.rows = { ...r.rows, ...(empty ? {} : this.catRefs(r.rows)), ...LATER };
      this.conflicts = r.conflicts.map(parseHolder).filter((h): h is AvatarHolder => !!h);
    }
  }

  // 小像传的图正好是猫猫组里那张: 主人建包时收进了包 (行指向包里那张, 设置页写 "猫猫组 #3")
  private catRefs(rows: AvatarRows): AvatarRows {
    const out: AvatarRows = {};
    for (const [h, ref] of Object.entries(rows)) if ("photo" in ref && CAT.includes(ref.photo)) out[h] = { pack: CATS_PACK, item: ref.photo };
    return out;
  }

  private row(w: Who): AvatarHolderRow {
    const own = this.rows[w.holder] ?? null;
    const follow = w.follows ? (this.rows[w.follows] ?? null) : null;
    const r = resolveAvatar({ own, follow, kind: w.kind, key: w.key, defaults: this.defaults, packs: this.packs });
    return { holder: w.holder, kind: w.kind, name: w.name, ...(w.where ? { where: w.where } : {}), ...(w.follows ? { follows: w.follows } : {}), ...(own ? { ref: own } : {}), shown: r.shown, from: r.from };
  }

  state(): AvatarState {
    // 冲突在主人统一后 (账号那行有了, 或 Agent 都跟账号了) 消掉
    const live = this.conflicts.filter((a) => this.who.some((w) => w.follows === a && this.rows[w.holder] && JSON.stringify(this.rows[w.holder]) !== JSON.stringify(this.rows[a])));
    return { packs: this.packs.map((p) => ({ ...p, items: [...p.items] })), defaults: { ...this.defaults }, holders: this.who.map((w) => this.row(w)), conflicts: live, canEdit: true };
  }

  /** 一个对象现在画的那张 (迁移前为老逻辑落到的默认那张) */
  shown(holder: AvatarHolder): AvatarShown {
    const w = this.who.find((x) => x.holder === holder);
    return w ? this.row(w).shown : {};
  }

  /** 群里在读的 face: 老字段 seed 与品牌照旧, after 再带服务端算好的 shown */
  botFace(grantId: string, product?: AgentFace["product"]): AgentFace {
    const w = this.who.find((x) => x.holder === grantHolder(grantId));
    const seed = grantId === MOCK_HARK_GRANT ? MOCK_HARK_SEED : w?.key;
    return { ...(seed ? { seed } : {}), ...(product ? { product } : {}), ...(this.mode === "after" ? { shown: this.shown(grantHolder(grantId)) } : {}) };
  }

  private packOf(path: string): string | null {
    const base = `${PATH_AVATAR_PACKS}/`;
    return path.startsWith(base) ? decodeURIComponent(path.slice(base.length)) : null;
  }

  /** 拦 avatar-state 的请求与包里图的地址; 不是这些给 undefined (交回 harness 原有路由)。 */
  route(path: string, init?: RequestInit): unknown {
    const method = init?.method ?? "GET";
    const body = (() => {
      try {
        return JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      } catch {
        return {};
      }
    })();
    const avatarBase = PATH_AVATAR.replace("{id}", "");
    if (path.startsWith(avatarBase) && method === "GET") {
      const url = IMG.get(decodeURIComponent(path.slice(avatarBase.length)));
      return url ? fetch(url) : undefined;
    }
    if (path === PATH_AVATAR_STATE) return this.state();
    if (path === PATH_AVATAR_LOCAL) return {};
    if (path === PATH_AVATAR_REF && method === "PUT") {
      const h = parseHolder(body.holder);
      if (!h) return Response.json({ error: "认不出这个对象", code: "BAD_REQUEST" }, { status: 400 });
      const ref: AvatarRef | null = body.ref === null ? null : parseRef(body.ref);
      if (ref) this.rows[h] = ref;
      else delete this.rows[h];
      return this.state();
    }
    if (path === PATH_AVATAR_DEFAULTS && method === "PUT") {
      const k = body.kind as AvatarKind;
      if (k in this.defaults) this.defaults[k] = typeof body.pack === "string" ? body.pack : null;
      return this.state();
    }
    if (path === PATH_AVATAR_PACKS && method === "POST") {
      const id = `${USER_PACK_PREFIX}p${++this.seq}`;
      const items = Array.isArray(body.items) ? body.items.filter((x): x is string => typeof x === "string") : [];
      const pack: AvatarPack = { id, name: String(body.name ?? "新头像包"), source: "user", for: (body.for as AvatarPackFor) ?? "any", items, at: Date.now() };
      this.packs.push(pack);
      return { ...this.state(), id, pack };
    }
    const id = this.packOf(path);
    if (id) {
      const p = this.packs.find((x) => x.id === id);
      if (!p || p.source !== "user") return Response.json({ error: "只能改自己的包", code: "FORBIDDEN" }, { status: 403 });
      if (method === "DELETE") this.packs = this.packs.filter((x) => x.id !== id);
      if (method === "PATCH") {
        if (typeof body.name === "string") p.name = body.name;
        if (typeof body.for === "string") p.for = body.for as AvatarPackFor;
        if (Array.isArray(body.items)) p.items = body.items.filter((x): x is string => typeof x === "string");
      }
      return this.state();
    }
    return undefined;
  }
}

/** harness 里建一份: mode 不给按地址 &migrate, 都没有同 after; &empty=1 没有自己的包; gateway 是网关账号所在的网关 id (默认 gw) */
export function avatarMock(mode?: AvatarMockMode | null, gateway: string = MOCK_GW): AvatarMock {
  const q = new URLSearchParams(location.search);
  return new AvatarMock(mode ?? avatarMockMode(q) ?? "after", q.has("empty"), gateway);
}
