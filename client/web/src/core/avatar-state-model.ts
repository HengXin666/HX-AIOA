import {
  CTX_MENTION_PREFIX,
  MASCOT_PACK,
  acctHolder,
  grantHolder,
  parseHolder,
  parseRef,
  srcHolder,
  type AvatarDefaults,
  type AvatarFrom,
  type AvatarHolder,
  type AvatarHolderRow,
  type AvatarKind,
  type AvatarLocalPost,
  type AvatarPack,
  type AvatarPackPatch,
  type AvatarRef,
  type AvatarRefPut,
  type AvatarShown,
  type AvatarState,
} from "@hx-aioa/protocol";

// 头像统一 (#2123) 的纯逻辑: 服务端 GET avatar-state 的形状整理, 乐观更新怎么改本地那份, 设置页 "谁在用" 与包详情的计数, 冲突一键统一, 本机看板娘上报。
// 只画服务端下发的 shown; 乐观更新只在指向具体一张 (上传的图 / 包里那张) 时当场换图, 恢复默认与换默认包要按哈希分, 等服务端回来再换 (不在客户端算哈希选图)。

/** 发送者 id 到 holder: 外接令牌是 ctx:<令牌 id> (grant), 其余 (定时巡群, 系统发送者) 按 sourceId (src)。 */
export function holderOfSource(sid: string): AvatarHolder {
  return sid.startsWith(CTX_MENTION_PREFIX) ? grantHolder(sid.slice(CTX_MENTION_PREFIX.length)) : srcHolder(sid);
}

/** acct:<网关>/<账号 id> 拆开; 不是账号给 null。 */
export function acctOf(h: string): { gateway: string; accountId: string } | null {
  const m = /^acct:([^/\s]+)\/(\S+)$/.exec(h);
  return m ? { gateway: m[1]!, accountId: m[2]! } : null;
}

export const kindOfHolder = (h: AvatarHolder): AvatarKind => (h.startsWith("acct:") ? "gateway" : h.startsWith("grant:") ? "agent" : "sender");

/** 包里一张画成什么: 内置包是文件名, 用户包与插件包是图 id。 */
export function itemShown(p: Pick<AvatarPack, "source">, item: string): AvatarShown {
  return p.source === "builtin" ? { builtin: item } : { img: item };
}

const isShown = (v: unknown): v is AvatarShown => {
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  if ("img" in o) return typeof o.img === "string";
  if ("builtin" in o) return typeof o.builtin === "string";
  return true;
};
/** 下发的 shown 整理: 认不出形状当作没给 (画两端原有兜底)。 */
export function parseShown(v: unknown): AvatarShown | undefined {
  if (!isShown(v)) return undefined;
  const o = v as Record<string, unknown>;
  if (typeof o.img === "string" && o.img) return { img: o.img };
  if (typeof o.builtin === "string" && o.builtin) return { builtin: o.builtin };
  return {};
}

const KINDS: AvatarKind[] = ["agent", "gateway", "sender"];
const SOURCES = new Set(["builtin", "user", "plugin"]);
const FORS = new Set(["any", "agent", "gateway"]);

function parsePack(v: unknown): AvatarPack | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (typeof o.id !== "string" || typeof o.name !== "string" || !SOURCES.has(String(o.source)) || !Array.isArray(o.items)) return null;
  return {
    id: o.id,
    name: o.name,
    source: o.source as AvatarPack["source"],
    for: (FORS.has(String(o.for)) ? o.for : "any") as AvatarPack["for"],
    items: o.items.filter((x): x is string => typeof x === "string"),
    ...(typeof o.hashSpan === "number" ? { hashSpan: o.hashSpan } : {}),
    ...(typeof o.at === "number" ? { at: o.at } : {}),
    ...(typeof o.plugin === "string" ? { plugin: o.plugin } : {}),
  };
}

function parseFrom(v: unknown): AvatarFrom {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const via = o.via === "own" || o.via === "follow" ? o.via : "default";
  return { via, ...(typeof o.pack === "string" ? { pack: o.pack } : {}), ...(typeof o.item === "string" ? { item: o.item } : {}), ...(o.photo === true ? { photo: true } : {}) };
}

function parseRow(v: unknown): AvatarHolderRow | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const holder = parseHolder(o.holder);
  if (!holder) return null;
  const kind = KINDS.includes(o.kind as AvatarKind) ? (o.kind as AvatarKind) : kindOfHolder(holder);
  const follows = parseHolder(o.follows);
  const ref = parseRef(o.ref);
  return {
    holder,
    kind,
    name: typeof o.name === "string" && o.name ? o.name : holder,
    ...(typeof o.where === "string" && o.where ? { where: o.where } : {}),
    ...(follows ? { follows } : {}),
    ...(ref ? { ref } : {}),
    shown: parseShown(o.shown) ?? {},
    from: parseFrom(o.from),
  };
}

/** GET avatar-state 的回包整理: 不是这个形状给 null; 缺的段按空 (没有自己的包, 没设默认等服务端补)。 */
export function parseState(v: unknown): AvatarState | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (!Array.isArray(o.packs) || !Array.isArray(o.holders)) return null;
  const d = (o.defaults && typeof o.defaults === "object" ? o.defaults : {}) as Record<string, unknown>;
  const defaults = Object.fromEntries(KINDS.map((k) => [k, typeof d[k] === "string" ? d[k] : null])) as AvatarDefaults;
  return {
    packs: o.packs.map(parsePack).filter((p): p is AvatarPack => !!p),
    defaults,
    holders: o.holders.map(parseRow).filter((r): r is AvatarHolderRow => !!r),
    conflicts: Array.isArray(o.conflicts) ? o.conflicts.map(parseHolder).filter((h): h is AvatarHolder => !!h) : [],
    canEdit: o.canEdit === true,
  };
}

/** 指向具体一张时画什么 (不用哈希): 上传的图, 包里那张; 种子与指向没了的给 null (等服务端)。 */
export function concrete(s: Pick<AvatarState, "packs">, ref: AvatarRef): { shown: AvatarShown; pack?: string; item?: string; photo?: boolean } | null {
  if ("photo" in ref) return { shown: { img: ref.photo }, photo: true };
  if ("seed" in ref) return null;
  const p = s.packs.find((x) => x.id === ref.pack);
  if (!p || !p.items.includes(ref.item)) return null;
  return { shown: itemShown(p, ref.item), pack: p.id, item: ref.item };
}

const fromOf = (via: AvatarFrom["via"], c: NonNullable<ReturnType<typeof concrete>>): AvatarFrom => ({ via, ...(c.pack ? { pack: c.pack } : {}), ...(c.item ? { item: c.item } : {}), ...(c.photo ? { photo: true } : {}) });

/** 乐观改一行 (PUT ref): 自己那行与跟着它的 (接了这个账号又没自己那行的 Agent) 当场换; 恢复默认时有账号可跟就画账号那张, 否则留着旧图等服务端。 */
export function applyRef(s: AvatarState, holder: AvatarHolder, ref: AvatarRef | null): AvatarState {
  const byId = new Map(s.holders.map((h) => [h.holder, h]));
  const set = (h: AvatarHolderRow): AvatarHolderRow => {
    if (h.holder !== holder) return h;
    const { ref: _old, ...rest } = h;
    if (ref) {
      const c = concrete(s, ref);
      return c ? { ...rest, ref, shown: c.shown, from: fromOf("own", c) } : { ...rest, ref };
    }
    const up = h.follows ? byId.get(h.follows) : undefined;
    return up ? { ...rest, shown: up.shown, from: { ...up.from, via: "follow" } } : rest;
  };
  const mid = s.holders.map(set);
  const me = mid.find((h) => h.holder === holder);
  const holders = me ? mid.map((h) => (h.follows === holder && !h.ref ? { ...h, shown: me.shown, from: { ...me.from, via: "follow" as const } } : h)) : mid;
  // 改到冲突的 grant 或账号后, 冲突是否还在由服务端回来再定; 统一完 (账号下没有不同的覆盖) 先拿掉
  const conflicts = s.conflicts.filter((a) => holders.some((h) => h.follows === a && h.ref && !sameRef(h.ref, holders.find((x) => x.holder === a)?.ref)));
  return { ...s, holders, conflicts };
}

export function sameRef(a?: AvatarRef | null, b?: AvatarRef | null): boolean {
  return !!a && !!b && JSON.stringify(parseRef(a)) === JSON.stringify(parseRef(b));
}

/** 乐观改默认包 (PUT defaults): 只改选中的值, 没设头像的对象换成哪张要按哈希分, 等服务端。 */
export function applyDefault(s: AvatarState, kind: AvatarKind, pack: string | null): AvatarState {
  return { ...s, defaults: { ...s.defaults, [kind]: pack } };
}

/** 乐观改包 (PATCH): 改名, 加图; 删掉的图在用的对象等服务端回来再落到默认。 */
export function applyPackPatch(s: AvatarState, id: string, p: AvatarPackPatch): AvatarState {
  return { ...s, packs: s.packs.map((x) => (x.id === id ? { ...x, ...(p.name !== undefined ? { name: p.name } : {}), ...(p.for ? { for: p.for } : {}), ...(p.items ? { items: p.items } : {}) } : x)) };
}

/** 新建的包排在用户包最后 (插件包前面), 同设置页的顺序。 */
export function applyPackAdd(s: AvatarState, p: AvatarPack): AvatarState {
  const at = s.packs.findIndex((x) => x.source === "plugin");
  const packs = at < 0 ? [...s.packs, p] : [...s.packs.slice(0, at), p, ...s.packs.slice(at)];
  return { ...s, packs };
}

export function applyPackDrop(s: AvatarState, id: string): AvatarState {
  return { ...s, packs: s.packs.filter((x) => x.id !== id), defaults: Object.fromEntries(Object.entries(s.defaults).map(([k, v]) => [k, v === id ? null : v])) as AvatarDefaults };
}

/** 设置页包行的 "N 个在用": 现在画的是这个包里的图 (自己选的, 跟账号的, 没设按默认分到的都算)。 */
export const usedBy = (s: AvatarState, pack: string): number => s.holders.filter((h) => h.from.pack === pack).length;

/** 包详情里这一张谁在用 (删图前确认要列出来)。 */
export const usersOf = (s: AvatarState, pack: string, item: string): AvatarHolderRow[] => s.holders.filter((h) => h.from.pack === pack && h.from.item === item);

/** 账号下各自设了不同图的 Agent (冲突那几行)。 */
export const conflictRows = (s: AvatarState, acct: AvatarHolder): AvatarHolderRow[] => s.holders.filter((h) => h.follows === acct && h.ref);

/**
 * 冲突一键统一 (#30295 第 3 步的冲突, 设置页 "谁在用"): 账号有图就删掉各 Agent 的覆盖行 (都跟账号);
 * 账号没图时按选中的那个 Agent 的图写给账号, 再删各 Agent 的覆盖行。返回要依次 PUT 的写法。
 */
export function unifyPlan(s: AvatarState, acct: AvatarHolder, pick?: AvatarHolder): AvatarRefPut[] {
  const rows = conflictRows(s, acct);
  const mine = s.holders.find((h) => h.holder === acct)?.ref;
  const use = mine ?? rows.find((r) => r.holder === pick)?.ref;
  if (!use) return [];
  return [...(mine ? [] : [{ holder: acct, ref: use }]), ...rows.map((r) => ({ holder: r.holder, ref: null }))];
}

// ---- 本机看板娘 (#30295 第 4 步) ----
export const LEGACY_MASCOT_KEY = "aioa.cloudAgent.avatar.";
export const LEGACY_FACES_CACHE = "aioa.cloudAgent.faces";
const MASCOT_N = 12;

/**
 * 本机还留着的看板娘序号 (键 aioa.cloudAgent.avatar.<账号 id>, 值 0..11) 怎么上报: 只有主人 (canEdit) 上报, 按 avatar-state 里列出的
 * acct:<网关>/<账号 id> 每个网关各报一条 { holder, item: mascot/NN }; 报了的键删掉, 认不出的值直接删; 账号还没列出来 (网关离线) 的留到下次。成员只删不报。
 */
export function localPlan(local: Record<string, string>, s: Pick<AvatarState, "holders" | "canEdit">): { posts: AvatarLocalPost[]; drop: string[] } {
  const posts: AvatarLocalPost[] = [];
  const drop: string[] = [];
  for (const [key, raw] of Object.entries(local)) {
    if (!key.startsWith(LEGACY_MASCOT_KEY)) continue;
    const acc = key.slice(LEGACY_MASCOT_KEY.length);
    const i = Number(raw);
    if (!s.canEdit || !acc || !Number.isInteger(i) || i < 0 || i >= MASCOT_N) {
      drop.push(key);
      continue;
    }
    const hs = s.holders.filter((h) => acctOf(h.holder)?.accountId === acc);
    if (!hs.length) continue;
    for (const h of hs) posts.push({ holder: h.holder, item: `mascot/${String(i + 1).padStart(2, "0")}` });
    drop.push(key);
  }
  return { posts, drop };
}

/** 网关账号那一行: 给了网关按 acct:<网关>/<账号> 找, 没给 (老调用方只有账号 id) 按账号 id 找第一个。 */
export function accountRow(s: AvatarState | null, accountId: string, gateway?: string): AvatarHolderRow | undefined {
  if (!s) return undefined;
  if (gateway) return s.holders.find((h) => h.holder === acctHolder(gateway, accountId));
  return s.holders.find((h) => acctOf(h.holder)?.accountId === accountId);
}

// ---- 设置页的字 ----
export const KIND_TEXT: Record<AvatarKind, string> = { agent: "接入 Agent", gateway: "云网关账号", sender: "系统发送者" };
export const KIND_FULL: Record<AvatarKind, string> = { agent: "接入 Agent (本地 / 用户触发 / 定时巡群)", gateway: "云网关账号 (Hark, Muse ...)", sender: "系统发送者" };
export const SOURCE_TEXT: Record<AvatarPack["source"], string> = { builtin: "内置", user: "我的", plugin: "插件" };
export const GLYPH_TEXT = "来源图形";

/** 一行现在画的是什么: "猫猫组 #3", "二次元 #22 · 默认", "上传的图", "跟 Hark · 主号", "来源图形 · 默认"。 */
export function fromText(s: AvatarState, h: AvatarHolderRow): string {
  const f = h.from;
  const p = f.pack ? s.packs.find((x) => x.id === f.pack) : undefined;
  const pic = f.photo ? "上传的图" : p && f.item ? `${p.name} #${p.items.indexOf(f.item) + 1}` : "";
  if (f.via === "follow") {
    const up = h.follows ? s.holders.find((x) => x.holder === h.follows) : undefined;
    return `跟 ${up?.name ?? "网关账号"}${pic ? ` · ${pic}` : ""}`;
  }
  if (f.via === "default") return `${pic || GLYPH_TEXT} · 默认`;
  return pic || "自己设的";
}

/**
 * 服务端随资料下发的 shown (#2123: AgentFace.shown, 网关账号列表项 face.shown, SenderMeta.shown) 取出来。
 * 协议这几个类型还没加 shown 字段 (服务端同时在加), 这里按 unknown 读, 没给或认不出给 undefined。
 */
export function faceShown(x: unknown): AvatarShown | undefined {
  if (!x || typeof x !== "object") return undefined;
  const o = x as { shown?: unknown; face?: { shown?: unknown } };
  return parseShown(o.shown ?? o.face?.shown);
}
