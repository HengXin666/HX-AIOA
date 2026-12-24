import { BaseAgentAdapter, type AdapterFact, type AdapterNote, type AdapterScopeIn, type AdapterScopeOut } from "./agent-adapter";
import type { ConnectOptionId } from "./agent-connect";
import { CTX_PERMS_ANY_MODE, type AgentProduct, type CtxPerm } from "./ctx";
import { MANUAL_PERMS, manualDispatchLine } from "./mapping";

// Hark (#612 "Hark 的边界", #1167): 只在主人自己的 Hark 对话里派活; 没接网关账号时会话靠主人手动贴, 接了 (#640) 走网关桥接只读。
// 全仓只有这个文件写 Hark 的特例; 别的地方经 AgentAdapter 取
export const PROGRESS_HARK_LABEL = "Hark";
export const PROGRESS_HARK_ONLY = "在 Hark 对话里发需求, 它在那里回复";
const ID_PREFIX = /^hark_/;
// Hark API 拒了出口 IP (BotArk 报成 403 hark_forbidden)
const IP_REFUSED = /hark_forbidden|Hark API error 403|Hark 拒绝了请求/i;
// 选了网关账号的 Hark (#640): 回复由网关回调转进群 (#641), 令牌只读
const READ_ONLY: readonly CtxPerm[] = ["read"];
const DROP: readonly ConnectOptionId[] = ["perms", "mention"];

export class HarkAgentAdapter extends BaseAgentAdapter {
  override readonly product: AgentProduct = "hark";
  override readonly manual = true;
  override readonly cardOrigin = "hark" as const;
  override manualSession(target?: unknown): boolean {
    return !target;
  }
  /** 手动贴的只留读与归档用的发, 只有我能 @; 接了网关账号的是桥接 (#672), 只留读, 群里谁都能 @。 */
  override grantScope(x: AdapterScopeIn): AdapterScopeOut {
    const own = !x.target;
    const keep = own ? MANUAL_PERMS : READ_ONLY;
    return { perms: x.perms.filter((p) => keep.includes(p) || CTX_PERMS_ANY_MODE.includes(p)), mention: { mode: own ? "self" : "all" } };
  }
  override guide(): string {
    return "";
  }
  override connectDrop(): readonly ConnectOptionId[] {
    return DROP;
  }
  override connectNote(x: AdapterNote): string {
    return x.picked ? x.targetNote : manualDispatchLine(x.name);
  }
  override bareMessageId(id: string): string {
    return id.replace(ID_PREFIX, "");
  }
  override ipRefused(text: string): boolean {
    return IP_REFUSED.test(text) || super.ipRefused(text);
  }
  override cardFacts(): AdapterFact[] {
    return [{ label: PROGRESS_HARK_LABEL, value: PROGRESS_HARK_ONLY }];
  }
}
