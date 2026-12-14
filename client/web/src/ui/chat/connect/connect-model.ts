import type { ChatAgent, ConnectProgressIn, CtxGrant, CtxGrantTarget } from "@hx-aioa/protocol";
import { AGENT_KINDS, CLOUD_PRODUCT_TITLE, CTX_PRODUCT_TITLE, pickProducts, shownProduct, type AgentFeatured, type AgentKind, type AgentProduct, type CloudMode, type CloudProduct, type CtxProduct } from "@hx-aioa/protocol";
import { BRANDS, type BrandId } from "../../../agentgui/brands";

// 群里接入 Agent (#534 #571 #586): 顶部 云 Agent | 本地 Agent 两个 tab, 云 Agent 再分用户触发 / 定时巡群; 都先点产品, 再给名称与高级设置 (协议 CONNECT_OPTIONS), 点 生成一句话 才颁发
export type Family = "local" | "cloud";
export const FAMILIES: readonly Family[] = ["cloud", "local"];

export const kindOf = (family: Family, mode: CloudMode): AgentKind => (family === "local" ? "local" : mode === "user" ? "cloud-user" : "cloud-poll");

export const PRODUCT_PICK = "你用的是哪个";
export const NAME_LABEL = "名称";
export const MAKE = "生成一句话";

// 一格一句话: 每种 Agent 按产品各一格; 换格, 改名称, 改设置时没复制的那句收回
export type Slot = `${AgentKind}:${AgentProduct}`;
export const slotOf = (kind: AgentKind, product: AgentProduct | null): Slot | null => (product ? `${kind}:${product}` : null);
export const kindOfSlot = (s: Slot): AgentKind => s.slice(0, s.indexOf(":")) as AgentKind;
export const productOfSlot = (s: Slot): AgentProduct => s.slice(s.indexOf(":") + 1) as AgentProduct;
/** 这一类可点的产品与名字: 只有单独展示的 (#589, 实例设置 connectFeatured, 没设是协议默认), other 在最后兜底。 */
export const productTags = (f: Family, featured?: AgentFeatured): { value: AgentProduct; label: string }[] =>
  pickProducts(f, featured).map((p) => ({ value: p, label: f === "local" ? CTX_PRODUCT_TITLE[p as CtxProduct] : CLOUD_PRODUCT_TITLE[p as CloudProduct] }));

// 产品与品牌标不同名的: DSH 用 DeepSeek 的标, ChatGPT 用 OpenAI 的标 (同 Codex), Meta Muse 用 Meta 的标
const BRAND_OF: Partial<Record<AgentProduct, BrandId>> = { dsh: "deepseek", chatgpt: "codex", muse: "meta" };
/** tag 上的品牌图标; 兜底的 其他 返回 null。 */
export const productBrand = (p: AgentProduct): BrandId | null => BRAND_OF[p] ?? (p in BRANDS ? (p as BrandId) : null);
/** 已接入的 Agent 头像上的品牌: 不单独展示的产品按 其他 显示通用图标 (#589); 种类认不出也是通用图标。 */
export const shownBrand = (kind: AgentKind | undefined, p: AgentProduct, featured?: AgentFeatured): BrandId | null => (kind ? productBrand(shownProduct(AGENT_KINDS[kind].family, p, featured)) : null);
/** 外接令牌 Agent 头像的 brand (#590, 消息与群资料同一条, 同安卓 botBrand): 在读列表里有产品按 shownBrand, 画不出品牌或还没读到单独展示清单 (#603) 是通用图标 (false); 查不到令牌 (已结束) 或没点产品的旧令牌按名字认 (true)。 */
export const botBrand = (product: AgentProduct | undefined, kind: AgentKind | undefined, featured: AgentFeatured | null): BrandId | boolean => (product ? (featured && shownBrand(kind, product, featured)) ?? false : true);

// 生成过的一句话: ref 是外接令牌 id 或群密钥 keyId, 与服务端 agent_joined 帧对上; 没复制过的关窗或换格时收回
// target: 服务端已经网关送到时 (#645) 授权的目标 (带对话 projectId), 等待时就地看那个对话 (#647)
// grant: 同时带回的授权或定时巡群的 Agent (#653 #693), 接入进度从它起步, 之后重读刷新
export type LiveGrant = NonNullable<ConnectProgressIn["grant"]> & { target: CtxGrantTarget };
export type Cred = { slot: Slot; ref: string; line: string; copied: boolean; target?: CtxGrantTarget; grant?: LiveGrant };
/** 外接令牌的进度输入: 只有送到了账号的才有 (target)。 */
export const tokenLive = (g: CtxGrant): LiveGrant | undefined => (g.target ? { ...g, target: g.target } : undefined);
/** 定时巡群的进度输入 (#693): 群密钥 keyId 当 id, 送达与打开时间记在群资料的 Agent 上。 */
export const pollLive = (a: ChatAgent): LiveGrant | undefined =>
  a.target ? { id: a.keyId, created: a.created, target: a.target, ...(a.delivered ? { delivered: a.delivered } : {}), ...(a.opened ? { opened: a.opened } : {}), ...(a.joined ? { joined: a.joined } : {}), ...(a.active ? { used: a.active } : {}) } : undefined;
export const unused = (creds: readonly (Cred | undefined)[]): Cred[] => creds.filter((c): c is Cred => !!c && !c.copied);
export const credOf = (creds: readonly (Cred | undefined)[], ref: string): Cred | undefined => creds.find((c) => c?.ref === ref);
