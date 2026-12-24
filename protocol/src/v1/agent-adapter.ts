import type { ConnectOptionId } from "./agent-connect";
import type { AgentProduct, CtxMention, CtxPerm } from "./ctx";
import type { AgentSessionVia } from "./mapping";
import type { ProgressOrigin } from "./progress-card";

// 按产品多态的 Agent 适配器 (#1144 D, #1167): 产品间可能不同的行为只放这里, 调用方不按产品名写分支。
// 非特例产品 (其他云网关, 本地 Agent) 用 BaseAgentAdapter; 特例产品各自一个子类只覆盖不同的几项, 登记在 agent-adapters.ts;
// 服务端经切点 agent.adapter.resolve 选实现 (core: 查登记表, 查不到给 Base), 插件 around 认领自己的产品或包住已有的实现。

export type AdapterScopeIn = { perms: readonly CtxPerm[]; mention?: CtxMention; target?: unknown };
export type AdapterScopeOut = { perms: CtxPerm[]; mention?: CtxMention };
export type AdapterNote = { at: string; picked: boolean; targetNote: string; name: string };
export type AdapterFact = { label: string; value: string };

export interface AgentAdapter {
  /** 认领的产品; Base 不认领 (undefined)。 */
  readonly product?: AgentProduct;
  /** 只在主人自己对话里派活这一类 (#612): 权限固定, 不在群里领单, 接入窗口用提示条; 不论接没接网关账号。 */
  readonly manual: boolean;
  /** 会话靠主人手动贴 (不经网关): target 是接入时选的网关账号 (#640, 选了就走网关)。 */
  manualSession(target?: unknown): boolean;
  /** 会话走法 (由 manualSession 推出)。 */
  sessionVia(target?: unknown): AgentSessionVia;
  /** 切点 agent.grant.scope 的 core: 颁发前收紧权限与谁能 @。 */
  grantScope(x: AdapterScopeIn): AdapterScopeOut;
  /** 初始化与增量说明里 "与 Hark 交流的指南" 那一段 (#899): text 是提示词渲染好的正文。 */
  guide(text: () => string): string;
  /** 接入窗口要去掉的高级设置项。 */
  connectDrop(): readonly ConnectOptionId[];
  /** 选中产品后名称上方那一句 (用户触发的云 Agent)。 */
  connectNote(x: AdapterNote): string;
  /** 网关回的 messageId 去掉产品的来源前缀 (#880); 不是本产品的原样返回。 */
  bareMessageId(id: string): string;
  /** 上游原话说出口 IP 被拦 (#1055)。 */
  ipRefused(text: string): boolean;
  /** 进度卡来源 (#807): 本产品自己出的卡记哪个 origin, 以及卡上多出的几行。 */
  readonly cardOrigin?: ProgressOrigin;
  cardFacts(): AdapterFact[];
}

const IP_403 = /\b403\b/;
const VIA: Record<string, AgentSessionVia> = { true: "manual", false: "gateway" };

/** 非特例产品的默认行为 = #1167 之前网关 Agent 的行为。 */
export class BaseAgentAdapter implements AgentAdapter {
  readonly product?: AgentProduct;
  readonly manual: boolean = false;
  readonly cardOrigin?: ProgressOrigin;
  manualSession(_target?: unknown): boolean {
    return false;
  }
  sessionVia(target?: unknown): AgentSessionVia {
    return VIA[String(this.manualSession(target))]!;
  }
  grantScope(x: AdapterScopeIn): AdapterScopeOut {
    return { perms: [...x.perms], ...(x.mention ? { mention: x.mention } : {}) };
  }
  guide(text: () => string): string {
    return text();
  }
  connectDrop(): readonly ConnectOptionId[] {
    return [];
  }
  connectNote(x: AdapterNote): string {
    return x.at;
  }
  bareMessageId(id: string): string {
    return id;
  }
  ipRefused(text: string): boolean {
    return IP_403.test(text);
  }
  cardFacts(): AdapterFact[] {
    return [];
  }
}
