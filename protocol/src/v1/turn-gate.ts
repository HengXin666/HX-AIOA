// 派活回合完成门 (#2310, research D20): Agent 派的活落定为完成时, 回复里要有交付物的形态, 缺了就把缺什么送回同一回合接着干, 不靠巡检人工催。
// 只判形态 (有没有工作区 + 分支, 或 PR / issue 链接), 不判内容质量; 质量归独立评审 (#769) 与假完成巡检 (#2171)。

/** 实例设置键: 为 true 时完成门生效, 默认关 (不设或别的值都不拦)。 */
export const SETTING_TURN_GATE = "turnGate";
/** 同一回合最多退回几次; 退满后照常落定, 回执里标未带证据。 */
export const TURN_GATE_MAX = 2;
/** 退回时转发正文里写的说话人 (不是群成员, 转发提示词照原样写)。 */
export const TURN_GATE_BY = "完成门";

export type TurnGateMiss = "branch" | "link";
export const TURN_GATE_MISS_TEXT: Record<TurnGateMiss, string> = { branch: "工作区 + 分支", link: "PR / issue 链接" };

// 分支: "分支 xxx" / "branch: xxx" 写明的, 或 hxoa 的 worker 分支名 (hxoa/...)
const BRANCH = /(?:分支|branch)\s*[:：=]?\s*`?[\w./-]*[\w-]\/[\w./-]+|(?:^|[\s`(（"'])hxoa\/[\w.-]+/im;
// 链接: GitHub 的 PR / issue 地址
const LINK = /https?:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:pull|issues)\/\d+/i;

/** 回复里有没有分支与 PR / issue 链接 (纯函数, 两端共用)。 */
export function turnEvidence(text: string): { branch: boolean; link: boolean } {
  return { branch: BRANCH.test(text), link: LINK.test(text) };
}

// 交付线索 (#2422): 回执里列回合卡出现的 PR / commit 链接, 最多这么多条
export const TURN_DELIVERY_MAX = 3;
export const TURN_NO_DELIVERY = "无交付物";
const DELIVERY = /https?:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:pull\/\d+|commit\/[0-9a-f]{7,40})/gi;
/** 正文里的 PR / commit 链接 (去重, 按出现顺序, 最多 TURN_DELIVERY_MAX 条)。 */
export const turnDelivery = (text: string): string[] => [...new Set(text.match(DELIVERY) ?? [])].slice(0, TURN_DELIVERY_MAX);

/** 回复缺的交付物形态: 有分支或有链接之一就算带了证据 (空数组); 都没有时两项都缺。 */
export function turnGateMissing(text: string): TurnGateMiss[] {
  const e = turnEvidence(text);
  return e.branch || e.link ? [] : ["branch", "link"];
}

/** 退回时送回同一回合的话: 缺什么, 还剩几次。 */
export function turnGateAsk(missing: readonly TurnGateMiss[], left: number): string {
  return `补充: 这一回合还没带交付物, 缺 ${missing.map((m) => TURN_GATE_MISS_TEXT[m]).join(" 或 ")}。"已接入 / 收到" 不算完成, 做完把工作区名 + 分支, 或 PR / issue 链接写进回复再落定 (还能退回 ${left} 次)。`;
}

/** 退满后放行时回执里那一行。 */
export const turnGateMark = (missing: readonly TurnGateMiss[]): string => `未带证据: 缺 ${missing.map((m) => TURN_GATE_MISS_TEXT[m]).join(" 或 ")} (完成门已退回 ${TURN_GATE_MAX} 次)`;
