import { CLOUD_PRODUCTS, CTX_PRODUCTS, CTX_PRODUCT_PROMPT, cloudProductName, ctxProductName, type AgentProduct, type CloudProduct, type CtxPerm, type CtxProduct } from "./ctx";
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
  local: { family: "local", label: AGENT_FAMILY_LABEL.local, line: "被 @ 时干活, 用你电脑上的命令行", credential: "token", perms: ["read", "listen", "send"] },
  "cloud-user": { family: "cloud", mode: "user", label: AGENT_FAMILY_LABEL.cloud, line: "临时帮你干一件事, 用完就失效", credential: "token", perms: ["read", "listen", "send"] },
  "cloud-poll": { family: "cloud", mode: "poll", label: AGENT_FAMILY_LABEL.cloud, line: "长期定时看群, 自己接活处理", credential: "key", perms: ["read", "send"] },
};
export const AGENT_KIND_IDS: readonly AgentKind[] = ["local", "cloud-user", "cloud-poll"];
export const TOKEN_AGENT_KINDS: readonly TokenAgentKind[] = ["local", "cloud-user"];
export const CLOUD_MODES: readonly CloudMode[] = ["user", "poll"];
export const cloudKind = (m: CloudMode): AgentKind => (m === "user" ? "cloud-user" : "cloud-poll");
export const kindTitle = (k: AgentKind): string => {
  const i = AGENT_KINDS[k];
  return i.mode ? `${i.label} · ${CLOUD_MODE_TAB[i.mode]}` : i.label;
};

/** 权限只能是这种 Agent 上限的子集 (至少一项); 服务端颁发时据此拒收。 */
export const permsAllowed = (k: AgentKind, perms: readonly CtxPerm[]): boolean => perms.length > 0 && perms.every((p) => AGENT_KINDS[k].perms.includes(p));
/** 没填名字时的默认名: 种类名, 重名时加序号 (本地 Agent 2)。 */
export function defaultAgentName(k: AgentKind, taken: readonly string[]): string {
  const base = AGENT_KINDS[k].label;
  if (!taken.includes(base)) return base;
  for (let i = 2; ; i++) if (!taken.includes(`${base} ${i}`)) return `${base} ${i}`;
}
export const isTokenKind = (v: unknown): v is TokenAgentKind => (TOKEN_AGENT_KINDS as readonly unknown[]).includes(v);

// 令牌接入语: 本地 Agent 按产品选 (各产品的命令行写法不同), 用户触发的云 Agent 只有一份, 由服务端提示词定义
export const CLOUD_USER_PROMPT: PromptId = "cloud-user";
export const tokenPrompt = (k: TokenAgentKind, product: AgentProduct): PromptId => (k === "cloud-user" ? CLOUD_USER_PROMPT : (CTX_PRODUCT_PROMPT[product as CtxProduct] ?? CTX_PRODUCT_PROMPT.other));

// 接入窗口里 "你用的是哪个" (#571): 本地 Agent 按命令行, 云 Agent 按云端助理, 两份清单同形, other 都在最后兜底
export const FAMILY_PRODUCTS = { local: CTX_PRODUCTS, cloud: CLOUD_PRODUCTS } as const satisfies Record<AgentFamily, readonly AgentProduct[]>;
export const isFamilyProduct = (f: AgentFamily, v: unknown): v is AgentProduct => (FAMILY_PRODUCTS[f] as readonly unknown[]).includes(v);
/** 网页指引里写的产品名: 按这种 Agent 的清单认, 认不出或兜底的 other 返回空串。 */
export function productName(k: AgentKind, p: AgentProduct | undefined): string {
  const f = AGENT_KINDS[k].family;
  if (!isFamilyProduct(f, p)) return "";
  return f === "local" ? ctxProductName(p as CtxProduct) : cloudProductName(p as CloudProduct);
}

// 一句话接入 (#534): 三种 Agent 都只收这一句, 网页指引由服务端按凭据现算 (种类, 模式, 范围)
export const PATH_AGENT_SETUP = "/agent-setup/{secret}";
export const agentSetupUrl = (base: string, secret: string): string => `${base}${PATH_AGENT_SETUP.replace("{secret}", encodeURIComponent(secret))}`;
export const agentSetupLine = (url: string): string => `帮我按照 ${url} 严格操作`;

// 接入完成 (#534): 凭据第一次被用上时服务端在群里发一句 "<名字> 已接入", 并给颁发人推这一帧, 接入弹窗据此从 "正在等待接入" 变成完成
// ref: 外接令牌的 id (ctx_), 定时巡群是群密钥的 keyId
export type AgentJoinedFrame = { t: "agent_joined"; channel: string; ref: string; name: string };
export const agentJoinedText = (name: string): string => `${name} 已接入`;
