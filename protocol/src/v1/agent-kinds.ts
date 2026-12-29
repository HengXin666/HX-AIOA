import { CLOUD_PRODUCTS, CTX_PERMS, CTX_PRODUCTS, CTX_PRODUCT_PROMPT, CTX_SOURCE_TYPE, cloudProductName, ctxProductName, type AgentProduct, type CloudProduct, type CtxPerm, type CtxProduct } from "./ctx";
import type { PromptId } from "./prompts";

// 三种 Agent (#534): 本地 Agent 是本机命令行 (Claude Code, Codex 等); 云 Agent 跑在云端容器, 只能发消息指挥, 分用户触发与定时巡群两种模式
export type CloudMode = "user" | "poll";
export type AgentKind = "local" | "cloud-user" | "cloud-poll";
export type AgentFamily = "local" | "cloud";
// 本地 Agent 与用户触发的云 Agent 拿外接令牌 (hxc_, 按范围与权限读写群); 定时巡群的云 Agent 拿群密钥 (hxk_, 轮询本群)
export type AgentCredential = "token" | "key";
export type TokenAgentKind = Exclude<AgentKind, "cloud-poll">;

export type AgentKindInfo = {
  family: AgentFamily;
  mode?: CloudMode;
  label: string;
  // 一句话说明 (约 16 字), 两端入口与 tab 下面同用
  line: string;
  credential: AgentCredential;
  // 这种 Agent 能拿到的权限上限; 颁发时只能在里面挑
  perms: readonly CtxPerm[];
};

export const AGENT_FAMILY_LABEL: Record<AgentFamily, string> = { local: "本地 Agent", cloud: "云 Agent" };
export const AGENT_FAMILY_LINE: Record<AgentFamily, string> = { local: "你电脑上的 Claude Code, Codex 等", cloud: "云端容器里的个人助理, 发消息指挥它" };
export const CLOUD_MODE_TAB: Record<CloudMode, string> = { user: "用户触发", poll: "定时巡群" };

export const AGENT_KINDS: Record<AgentKind, AgentKindInfo> = {
  local: { family: "local", label: AGENT_FAMILY_LABEL.local, line: "被 @ 时干活, 用你电脑上的命令行", credential: "token", perms: ["read", "listen", "send", "dispatch", "register", "provision", "skills"] },
  "cloud-user": { family: "cloud", mode: "user", label: AGENT_FAMILY_LABEL.cloud, line: "被 @ 才干活, 范围内的群都能用", credential: "token", perms: ["read", "listen", "send", "dispatch", "register", "provision", "skills"] },
  "cloud-poll": { family: "cloud", mode: "poll", label: AGENT_FAMILY_LABEL.cloud, line: "长期定时看群, 自己接活处理", credential: "key", perms: ["read", "send"] },
};
export const AGENT_KIND_IDS: readonly AgentKind[] = ["local", "cloud-user", "cloud-poll"];
export const TOKEN_AGENT_KINDS: readonly TokenAgentKind[] = ["local", "cloud-user"];
export const CLOUD_MODES: readonly CloudMode[] = ["user", "poll"];
export const cloudKind = (m: CloudMode): AgentKind => (m === "user" ? "cloud-user" : "cloud-poll");
// 种类能力登记表 (#1167): 两端, 协议与服务端读这些字段, 不再按种类名写分支。family 哪一边; key 拿群密钥 (定时巡群, 接入走 /chat/agents, 有推送 / 全量两种接法);
// scoped 接入时选范围 (群 / 议题 / 项目...); bridged 接网关账号, 群里交给它的事转到那个账号的对话 (接的账号, 归档, 信息流); workspace 能经映射接工作区; prompt 令牌接入语用这一份 (没有就按产品选)
export type AgentKindCaps = { family: AgentFamily; key: boolean; scoped: boolean; bridged: boolean; workspace: boolean; prompt?: PromptId };
export const AGENT_KIND_CAPS: Record<AgentKind, AgentKindCaps> = {
  local: { family: "local", key: false, scoped: true, bridged: false, workspace: false },
  "cloud-user": { family: "cloud", key: false, scoped: true, bridged: true, workspace: true, prompt: "cloud-user" },
  "cloud-poll": { family: "cloud", key: true, scoped: false, bridged: false, workspace: false },
};
export const AGENT_FAMILY_CLOUD: Record<AgentFamily, boolean> = { local: false, cloud: true };
const FAMILY_KIND: Record<AgentFamily, (m: CloudMode) => AgentKind> = { local: () => "local", cloud: cloudKind };
export const kindOfFamily = (f: AgentFamily, m: CloudMode): AgentKind => FAMILY_KIND[f](m);
/** 用群密钥 (hxk_) 的种类 (定时巡群): 接入走 /chat/agents, 有推送 / 全量两种接法。 */
export const keyKind = (k: AgentKind): k is Exclude<AgentKind, TokenAgentKind> => AGENT_KIND_CAPS[k].key;
export const kindTitle = (k: AgentKind): string => {
  const i = AGENT_KINDS[k];
  return i.mode ? `${i.label} · ${CLOUD_MODE_TAB[i.mode]}` : i.label;
};

/** 权限只能是这种 Agent 上限的子集 (至少一项); 服务端颁发时据此拒收。 */
export const permsAllowed = (k: AgentKind, perms: readonly CtxPerm[]): boolean => perms.length > 0 && perms.every((p) => AGENT_KINDS[k].perms.includes(p));
export const isTokenKind = (v: unknown): v is TokenAgentKind => (TOKEN_AGENT_KINDS as readonly unknown[]).includes(v);

// 令牌接入语: 本地 Agent 按产品选 (各产品的命令行写法不同), 用户触发的云 Agent 只有一份, 由服务端提示词定义
export const CLOUD_USER_PROMPT: PromptId = "cloud-user";
export const tokenPrompt = (k: TokenAgentKind, product: AgentProduct): PromptId => AGENT_KIND_CAPS[k].prompt ?? CTX_PRODUCT_PROMPT[product as CtxProduct] ?? CTX_PRODUCT_PROMPT.other;

// 接入窗口里 "你用的是哪个" (#571): 本地 Agent 按命令行, 云 Agent 按云端助理, 两份清单同形, other 都在最后兜底
export const FAMILY_PRODUCTS = { local: CTX_PRODUCTS, cloud: CLOUD_PRODUCTS } as const satisfies Record<AgentFamily, readonly AgentProduct[]>;
export const isFamilyProduct = (f: AgentFamily, v: unknown): v is AgentProduct => (FAMILY_PRODUCTS[f] as readonly unknown[]).includes(v);
export const OTHER_PRODUCT = "other" satisfies CtxProduct & CloudProduct;

// 接入弹窗单独展示的产品 (#589): 实例设置 connectFeatured, 服务端校验后随本群在读一起下发, 两端照它画; 没设时用这份默认 (主人在 issue 里勾的)
// 没列的仍留在上面的清单里 (分类推导与旧记录靠它), 弹窗里归进该边的 其他, 显示时用通用图标
export type AgentFeatured = { local: readonly CtxProduct[]; cloud: readonly CloudProduct[] };
export const FEATURED_PRODUCTS: AgentFeatured = {
  local: ["claude", "codex", "antigravity", "opencode", "pi", "dsh", "omp"],
  cloud: ["hark", "grok", "muse"],
};
export const SETTING_CONNECT_FEATURED = "connectFeatured";
const AGENT_FAMILIES: readonly AgentFamily[] = ["local", "cloud"];
/** 设置值校验: {local, cloud} 两边都是该边清单里的产品 id (不含 other), 重复的去掉; 通过返回规整后的值, 否则返回原因。 */
export function parseFeatured(v: unknown): AgentFeatured | string {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return "必须是 {local, cloud}";
  const o = v as Record<string, unknown>;
  const out: Record<AgentFamily, AgentProduct[]> = { local: [], cloud: [] };
  for (const f of AGENT_FAMILIES) {
    const l = o[f];
    if (!Array.isArray(l) || !l.every((p) => p !== OTHER_PRODUCT && isFamilyProduct(f, p))) return `${f} 只能是${AGENT_FAMILY_LABEL[f]}清单里的产品 id (不含 ${OTHER_PRODUCT})`;
    out[f] = [...new Set(l as AgentProduct[])];
  }
  return out as AgentFeatured;
}
/** 生效的单独展示清单: 设置值不合法或没设时用默认。 */
export const featuredOf = (v: unknown): AgentFeatured => {
  const f = v === undefined ? FEATURED_PRODUCTS : parseFeatured(v);
  return typeof f === "string" ? FEATURED_PRODUCTS : f;
};
/** 弹窗里这一边的 tag: 单独展示的产品 (只认这边清单里的 id), 最后是兜底的 其他。 */
export function pickProducts(f: AgentFamily, featured: AgentFeatured = FEATURED_PRODUCTS): AgentProduct[] {
  return [...featured[f].filter((p): p is AgentProduct => p !== OTHER_PRODUCT && isFamilyProduct(f, p)), OTHER_PRODUCT];
}
/** 显示用的产品: 单独展示的原样, 其余 (含已接入的旧记录) 显示为 其他; 云还是本地照旧按原产品推导 (tokenKindOf)。 */
export const shownProduct = (f: AgentFamily, p: unknown, featured: AgentFeatured = FEATURED_PRODUCTS): AgentProduct => (isFamilyProduct(f, p) && (featured[f] as readonly unknown[]).includes(p) ? p : OTHER_PRODUCT);
/** 网页指引里写的产品名: 按这种 Agent 的清单认, 认不出或兜底的 other 返回空串。 */
export function productName(k: AgentKind, p: AgentProduct | undefined): string {
  const f = AGENT_KINDS[k].family;
  if (!isFamilyProduct(f, p)) return "";
  return f === "local" ? ctxProductName(p as CtxProduct) : cloudProductName(p as CloudProduct);
}

// 分类只从数据推导 (#586): 群密钥来源是定时巡群; 外接令牌按产品认 (只在一张清单里的产品定了是本地还是云), 两张都有或没点产品时才看存的种类; 都认不出就是未知, 不冒充本地
export const AGENT_SOURCE_TYPE = "agent";
export const AGENT_UNKNOWN_LABEL = "Agent";
const familyOfProduct = (p: unknown): AgentFamily | undefined => {
  const local = isFamilyProduct("local", p);
  return local === isFamilyProduct("cloud", p) ? undefined : local ? "local" : "cloud";
};
/** 外接令牌的种类: 产品定了云就是云 (存的若是本地改成用户触发), 定了本地就是本地, 否则用存的种类; 认不出返回 undefined。 */
export function tokenKindOf(kind: unknown, product: unknown): TokenAgentKind | undefined {
  const f = familyOfProduct(product);
  if (f === "local") return "local";
  if (f === "cloud") return isTokenKind(kind) && AGENT_FAMILY_CLOUD[AGENT_KIND_CAPS[kind].family] ? kind : "cloud-user";
  return isTokenKind(kind) ? kind : undefined;
}
/** 消息来源是哪种 Agent: 服务端发外接令牌的消息时把种类盖在 source.kind 上; 人和其它来源返回 undefined。 */
export function sourceAgentKind(src: { type?: string; kind?: string }): AgentKind | undefined {
  if (src.type === AGENT_SOURCE_TYPE) return "cloud-poll";
  return src.type === CTX_SOURCE_TYPE && isTokenKind(src.kind) ? src.kind : undefined;
}
/** 身份标上的种类: 本地 Agent / 云 Agent; 认不出写 Agent。 */
export const agentFamilyLabel = (k: AgentKind | undefined): string => (k ? AGENT_FAMILY_LABEL[AGENT_KINDS[k].family] : AGENT_UNKNOWN_LABEL);

// 群管理的外接读取开关 (#586): 只管成员拿外接令牌接入的两种, 标题只说它管到的那一类, 两端照这里写
export const CTX_TOGGLE = "允许成员接入的 Agent 读取";
export const CTX_TOGGLE_SUB = `关掉后${AGENT_FAMILY_LABEL.local} 与用户触发的${AGENT_FAMILY_LABEL.cloud} 都看不到也发不了这个群; 定时巡群不受影响`;
// 范围 Agent 读本群 (#723, 群资料 scopeRead): 接入范围是域 / 项目 / 工作区的 Agent 在别的群干活时能不能读本群; 只有群主能改 (服务端只收群主的 scopeRead), 副文案写明和上面外接读取开关的关系
export const SCOPE_READ_TOGGLE = "范围 Agent 读本群";
export const SCOPE_READ_TOGGLE_SUB = "关掉后, 其他群里的任务读不到本群; 在本群 @ 它不受影响; 上面「允许成员接入的 Agent 读取」关掉时这项不起作用 (Agent 都进不来本群)";
// 网关回复归档开关 (#641): 群资料里该 Agent 行的管理弹层, 默认开
export const CTX_ARCHIVE = "回复归档到群";
export const CTX_ARCHIVE_SUB = "网关回复落定后自动以它的身份发进本群; 关掉后不再转, 已转的不动";
// 回复按信息流展示 (#710): 用户触发的桥接回复与定时巡群的推送都认; 关掉按原文显示 (说明里不写实现词)
export const CTX_FEED = "回复按信息流展示";
export const CTX_FEED_SUB = "回复里的条目显示成卡片; 关掉后按原文显示, 已发的不动";

// 桥接 Agent 重置 (#811): 管理弹层一行 + 确认框, 两端照这里写
export const BRIDGE_RESET = "重置";
export const BRIDGE_RESET_SUB = "新开一个对话并重发接入语, 避免旧任务的记忆混进来";
export const BRIDGE_RESET_DESC = "新开一个对话并重发接入语, 旧对话保留, 之后群里交给它的事发到新对话";
export const BRIDGE_RESET_DONE = "已重置, 接入语已发到新对话";
export const bridgeResetTitle = (name: string): string => `重置 ${name}?`;

// 一句话接入 (#534): 三种 Agent 都只收这一句, 网页指引由服务端按凭据现算 (种类, 模式, 范围)
export const PATH_AGENT_SETUP = "/agent-setup/{secret}";
export const agentSetupUrl = (base: string, secret: string): string => `${base}${PATH_AGENT_SETUP.replace("{secret}", encodeURIComponent(secret))}`;
export const agentSetupLine = (url: string): string => `帮我按照 ${url} 严格操作`;

// 接入完成 (#534 #585): 凭据第一次被用上时, 群里那句 "<名字> 已接入" 以 Agent 自己的身份发 (来源同它平时发消息), 并给颁发人推这一帧, 接入弹窗据此从 "正在等待接入" 变成完成
// ref: 外接令牌的 id (ctx_), 定时巡群是群密钥的 keyId
export type AgentJoinedFrame = { t: "agent_joined"; channel: string; ref: string; name: string };
export const agentJoinedText = (name: string): string => `${name} 已接入`;

// 权限组预设 (#1488): 一键套用, 套完还能微调。root 全给且以后新增的权限自动包含 (令牌记 root, 读出时展开);
// 管理员 / 开发者是固定的一组。套用只并不减 (已有的不冲掉), 结果按授权人允许集收窄 (不超授权人)。
export type CtxPermPreset = "root" | "admin" | "dev";
export type CtxPermPresetInfo = { label: string; line: string; perms: readonly CtxPerm[] | "all" };
export const CTX_PERM_PRESETS: Record<CtxPermPreset, CtxPermPresetInfo> = {
  root: { label: "root", line: "全给, 以后新增的权限也自动包含", perms: "all" },
  admin: { label: "管理员", line: "能干活, 调度网关 Agent, 接别的 Agent 进群, 开通工作区, 写共享 skill", perms: ["read", "listen", "send", "dispatch", "register", "provision", "skills"] },
  dev: { label: "开发者", line: "读群, 被 @ 开工, 发消息, 开通工作区写代码", perms: ["read", "listen", "send", "provision"] },
};
export const CTX_PERM_PRESET_IDS: readonly CtxPermPreset[] = ["root", "admin", "dev"];
// 子令牌 (#877 自助接入进来的) 不继承的权限, root 也不例外
export const CTX_PERMS_NOT_INHERITED: readonly CtxPerm[] = ["register", "dispatch", "provision", "skills"];

const ordered = (s: ReadonlySet<CtxPerm>): CtxPerm[] => CTX_PERMS.filter((p) => s.has(p));

/** 套一个预设: 已有的 ∪ 预设, 再按允许集 (授权人能给的) 收窄; root 的 "all" 即允许集全部。 */
export function presetApply(current: readonly CtxPerm[], preset: CtxPermPreset, allowed: readonly CtxPerm[]): CtxPerm[] {
  const want = CTX_PERM_PRESETS[preset].perms;
  const add = want === "all" ? allowed : want;
  return ordered(new Set([...current, ...add].filter((p) => allowed.includes(p))));
}

/** root 令牌的实际权限: 种类允许集全部 (含以后新增), 子令牌去掉不继承的那几项。 */
export function agentRootPerms(g: { kind: AgentKind; parent?: string }): CtxPerm[] {
  return ordered(new Set(AGENT_KINDS[g.kind].perms.filter((p) => !(g.parent && CTX_PERMS_NOT_INHERITED.includes(p)))));
}

/** 读出令牌时用: root 的按 agentRootPerms 展开, 其它原样。 */
export const withRootPerms = <G extends { kind: AgentKind; parent?: string; root?: boolean; perms: CtxPerm[] }>(g: G): G => (g.root ? { ...g, perms: agentRootPerms(g) } : g);
