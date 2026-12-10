import { AGENT_KINDS, CLOUD_PRODUCT_TITLE, CTX_PRODUCT_TITLE, FAMILY_PRODUCTS, type AgentKind, type AgentProduct, type CloudMode, type CloudProduct, type CtxGrantCreate, type CtxProduct, type TokenAgentKind } from "@hx-aioa/protocol";
import { BRANDS, type BrandId } from "../../../agentgui/brands";

// 群里接入 Agent (#534 #571): 顶部 云 Agent | 本地 Agent 两个 tab, 云 Agent 再分用户触发 / 定时巡群; 两个 tab 都先点用的是哪个产品; 只教 Agent 怎么接进群, 要它做什么由群里的人 @ 它说, 只有定时巡群写每轮任务
export type Family = "local" | "cloud";
export const FAMILIES: readonly Family[] = ["cloud", "local"];

export const kindOf = (family: Family, mode: CloudMode): AgentKind => (family === "local" ? "local" : mode === "user" ? "cloud-user" : "cloud-poll");

export const PRODUCT_PICK = "你用的是哪个";
export const USER_NOTE = "接入后在群里 @ 它下指令";
export const POLL_TASK = "每轮做什么";
export const POLL_HINT = "比如: 看 linux.do 最新帖子, 挑出福利, 开源项目和 AI 资讯发到本群, 跳过广告; 没有新的就不出声";

// 一格一句话: 每种 Agent 按产品各一格; 换格时没复制的那句收回
export type Slot = `${AgentKind}:${AgentProduct}`;
export const slotOf = (kind: AgentKind, product: AgentProduct | null): Slot | null => (product ? `${kind}:${product}` : null);
export const kindOfSlot = (s: Slot): AgentKind => s.slice(0, s.indexOf(":")) as AgentKind;
export const productOfSlot = (s: Slot): AgentProduct => s.slice(s.indexOf(":") + 1) as AgentProduct;
/** 这一类可点的产品与名字, 顺序照协议清单, other 在最后兜底。 */
export const productTags = (f: Family): { value: AgentProduct; label: string }[] =>
  FAMILY_PRODUCTS[f].map((p) => ({ value: p, label: f === "local" ? CTX_PRODUCT_TITLE[p as CtxProduct] : CLOUD_PRODUCT_TITLE[p as CloudProduct] }));
// 打开或换到这一格就颁发; 定时巡群要先写任务再点 生成一句话
export const autoIssue = (s: Slot): boolean => kindOfSlot(s) !== "cloud-poll";

/** 外接令牌的请求: 范围就是这个群, 权限取这种 Agent 的上限; 名字由服务端按种类给; 带主人点的产品。 */
export function tokenRequest(kind: TokenAgentKind, channel: string, product?: AgentProduct): CtxGrantCreate {
  return { kind, scope: { kind: "room", channel }, perms: [...AGENT_KINDS[kind].perms], ...(product ? { product } : {}) };
}

/** 定时巡群的请求体: 可读本群, 完整接入, 每轮任务是主人写的那句, 带主人点的云 Agent 产品。 */
export const pollBody = (channel: string, task: string, product?: CloudProduct) => ({ reads: [channel], mode: "full" as const, task: task.trim(), ...(product ? { product } : {}) });

// 产品与品牌标不同名的: DSH 用 DeepSeek 的标, ChatGPT 用 OpenAI 的标 (同 Codex), Meta Muse 用 Meta 的标
const BRAND_OF: Partial<Record<AgentProduct, BrandId>> = { dsh: "deepseek", chatgpt: "codex", muse: "meta" };
/** tag 上的品牌图标; 兜底的 其他 返回 null。 */
export const productBrand = (p: AgentProduct): BrandId | null => BRAND_OF[p] ?? (p in BRANDS ? (p as BrandId) : null);

// 生成过的一句话: ref 是外接令牌 id 或群密钥 keyId, 与服务端 agent_joined 帧对上; 没复制过的关窗或换格时收回
export type Cred = { slot: Slot; ref: string; line: string; copied: boolean };
export const unused = (creds: readonly (Cred | undefined)[]): Cred[] => creds.filter((c): c is Cred => !!c && !c.copied);
export const credOf = (creds: readonly (Cred | undefined)[], ref: string): Cred | undefined => creds.find((c) => c?.ref === ref);
