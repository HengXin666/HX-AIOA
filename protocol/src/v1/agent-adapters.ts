import { BaseAgentAdapter, type AgentAdapter } from "./agent-adapter";
import { HarkAgentAdapter } from "./agent-adapter-hark";
import type { AgentProduct } from "./ctx";
import type { ProgressOrigin } from "./progress-card";

// 内置适配器登记表 (#1167): 切点 agent.adapter.resolve 的 core 查它; 没登记的产品用 BASE_AGENT_ADAPTER
export const BASE_AGENT_ADAPTER: AgentAdapter = new BaseAgentAdapter();
export const AGENT_ADAPTERS: readonly AgentAdapter[] = [new HarkAgentAdapter()];
const byProduct = new Map(AGENT_ADAPTERS.flatMap((a) => (a.product ? [[a.product, a] as const] : [])));

/** 这个产品的内置适配器 (两端与协议纯函数用; 服务端经切点 agent.adapter.resolve, 插件可改)。 */
export const agentAdapterOf = (product: AgentProduct | undefined): AgentAdapter => (product && byProduct.get(product)) || BASE_AGENT_ADAPTER;

/** 只在自己对话里派活的产品 (原 MANUAL_PRODUCTS, 切点 agent.kinds 与旧数据修正用): 从登记表推导。 */
export const manualProducts = (): AgentProduct[] => AGENT_ADAPTERS.flatMap((a) => (a.manual && a.product ? [a.product] : []));

/** 不知道产品时 (只有 messageId 或报错原话): 任一适配器认得的来源前缀都去掉。 */
export const bareMessageId = (id: string): string => AGENT_ADAPTERS.reduce((x, a) => a.bareMessageId(x), id);
/** 不知道产品时: 任一适配器认作出口 IP 被拦。 */
export const ipRefusedText = (text: string): boolean => [BASE_AGENT_ADAPTER, ...AGENT_ADAPTERS].some((a) => a.ipRefused(text));
/** 进度卡 origin 对应的适配器多出的几行。 */
export const cardFactsOf = (origin: ProgressOrigin): Array<{ label: string; value: string }> => AGENT_ADAPTERS.find((a) => a.cardOrigin === origin)?.cardFacts() ?? [];
