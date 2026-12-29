import type { ChatAgent, ConnectProgressIn, CtxGrant, CtxGrantTarget } from "@hx-aioa/protocol";
import { kindOfFamily, CLOUD_PRODUCT_TITLE, type AgentFace, CTX_PRODUCT_TITLE, pickProducts, type AgentFeatured, type AgentKind, type AgentProduct, type CloudMode } from "@hx-aioa/protocol";
import { BRANDS, type BrandId } from "../../../agentgui/brands";
import type { Face } from "../../kit";
import { faceShown } from "../../../core/avatar-state-model";

// 群里接入 Agent (#534 #571 #586): 顶部 云 Agent | 本地 Agent 两个 tab, 云 Agent 再分用户触发 / 定时巡群; 都先点产品, 再给名称与高级设置 (协议 CONNECT_OPTIONS), 点 生成一句话 才颁发
export type Family = "local" | "cloud";
export const FAMILIES: readonly Family[] = ["cloud", "local"];

export const kindOf = (family: Family, mode: CloudMode): AgentKind => kindOfFamily(family, mode);

export const PRODUCT_PICK = "你用的是哪个";
export const NAME_LABEL = "名称";
export const MAKE = "生成一句话";

// 一格一句话: 每种 Agent 按产品各一格; 换格, 改名称, 改设置时没复制的那句收回
export type Slot = `${AgentKind}:${AgentProduct}`;
export const slotOf = (kind: AgentKind, product: AgentProduct | null): Slot | null => (product ? `${kind}:${product}` : null);
export const kindOfSlot = (s: Slot): AgentKind => s.slice(0, s.indexOf(":")) as AgentKind;
export const productOfSlot = (s: Slot): AgentProduct => s.slice(s.indexOf(":") + 1) as AgentProduct;
/** 这一类可点的产品与名字: 只有单独展示的 (#589, 实例设置 connectFeatured, 没设是协议默认), other 在最后兜底。 */
const PRODUCT_TITLE: Record<Family, Partial<Record<AgentProduct, string>>> = { local: CTX_PRODUCT_TITLE, cloud: CLOUD_PRODUCT_TITLE };
export const productTags = (f: Family, featured?: AgentFeatured): { value: AgentProduct; label: string }[] =>
  pickProducts(f, featured).map((p) => ({ value: p, label: PRODUCT_TITLE[f][p] ?? p }));

// 产品与品牌标不同名的: DSH 用 DeepSeek 的标, ChatGPT 用 OpenAI 的标 (同 Codex), Meta Muse 用 Meta 的标
const BRAND_OF: Partial<Record<AgentProduct, BrandId>> = { dsh: "deepseek", chatgpt: "codex", muse: "meta" };
/** tag 上的品牌图标; 兜底的 其他 返回 null。 */
export const productBrand = (p: AgentProduct): BrandId | null => BRAND_OF[p] ?? (p in BRANDS ? (p as BrandId) : null);
/** 服务端解析好的接入 Agent 头像 (#711, 切点 agent.face) 画成 KitAvatar: 设的图 > 它生成的头像 (seed, #757) > 产品的品牌 > 按 key (来源 id) 组合的兜底 (同安卓 rememberAgentFace)。 */
/** 服务端统一解析的那张 (#2123, AgentFace.shown) 有就先画, 群里, @ 候选, 右栏, 网关列表同一张。 */
export const agentKitFace = (f: AgentFace | undefined, key?: string): Face => {
  const shown = faceShown(f);
  return { kind: "agent", brand: !f?.seed && f?.product ? (productBrand(f.product) ?? false) : false, photo: f?.avatar, seed: f?.seed ?? key, ...(shown ? { shown } : {}) };
};

// 生成过的一句话: ref 是外接令牌 id 或群密钥 keyId, 与服务端 agent_joined 帧对上; 没复制过的关窗或换格时收回
// target: 服务端已经网关送到时 (#645) 授权的目标 (带对话 projectId), 等待时就地看那个对话 (#647)
// grant: 同时带回的授权或定时巡群的 Agent (#653 #693), 接入进度从它起步, 之后重读刷新
export type LiveGrant = NonNullable<ConnectProgressIn["grant"]> & { target: CtxGrantTarget };
// ws: 勾了工作区却有项没接上时的逐项说明 (#926), 全接上没有
export type Cred = { slot: Slot; ref: string; line: string; copied: boolean; target?: CtxGrantTarget; grant?: LiveGrant; ws?: string };
/** 外接令牌的进度输入: 只有送到了账号的才有 (target)。 */
export const tokenLive = (g: CtxGrant): LiveGrant | undefined => (g.target ? { ...g, target: g.target } : undefined);
/** 定时巡群的进度输入 (#693): 群密钥 keyId 当 id, 送达与打开时间记在群资料的 Agent 上。 */
export const pollLive = (a: ChatAgent): LiveGrant | undefined =>
  a.target ? { id: a.keyId, created: a.created, target: a.target, ...(a.delivered ? { delivered: a.delivered } : {}), ...(a.opened ? { opened: a.opened } : {}), ...(a.joined ? { joined: a.joined } : {}), ...(a.active ? { used: a.active } : {}) } : undefined;
export const unused = (creds: readonly (Cred | undefined)[]): Cred[] => creds.filter((c): c is Cred => !!c && !c.copied);
export const credOf = (creds: readonly (Cred | undefined)[], ref: string): Cred | undefined => creds.find((c) => c?.ref === ref);
