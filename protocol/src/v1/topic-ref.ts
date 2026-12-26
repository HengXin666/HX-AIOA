import { API_V1 } from "./constants";
import type { TopicStatus } from "./topic";

// 聊天里引用议题 (#1782, 议题 #24890): 只认 "议题#号" ("议题" 与 # 之间可隔一个空格); 光秃 #数字 是消息号或 GitHub 号, 永远不认。
// 号 1 到 9 位不以 0 开头; 紧跟数字, 英文字母, 下划线, ".数字", "-数字" 的不认 (下级编号); 代码与链接里的由两端的 Markdown 解析跳过。
// 安卓 kit TopicRefs.kt 同一条规则, 单测核对同一批例子。
export const TOPIC_REF_WORD = "议题";
export const TOPIC_REF_RE = /议题 ?#([1-9]\d{0,8})(?![A-Za-z0-9_]|[.-]\d)/g;
// 胶囊里的标题最多几个字, 超出省略
export const TOPIC_REF_TITLE_MAX = 14;
// 一次批量查最多几个号
export const TOPIC_REF_IDS_MAX = 50;
// 人用 (账号登录): 按号批量查看得到的议题; 看不到的群与不存在的号一样不返回
export const PATH_TOPIC_REFS = `${API_V1}/topic-refs`;
export const TOPIC_REFS_Q = "ids";
export type TopicRef = { id: number; room: string; title: string; status: TopicStatus };
export type TopicRefs = { refs: TopicRef[] };
// 具名切点: 消息正文里 议题#号 的画法 (入参 原文片段与号, 结果 渲染节点; core: 胶囊 = 状态图标 + #号 + 标题); 服务端按号解析 (core: 按群读权限过滤)
export const POINT_MESSAGE_TOPICREF = "ui.chat.message.topicref";

// 三种版式 (#1782 图例, Heng_Xin 2026-12-26: 几种都实现放设置里自己选, 默认推荐的胶囊): 两端外观同名同值
// pill = 胶囊 (图标 + #号 + 标题); compact = 紧凑 (图标 + #号, 标题悬停 / 长按看); link = 行内文字链 (图标 + 议题#号, 状态只靠颜色)
export const TOPIC_REF_LOOKS = ["pill", "compact", "link"] as const;
export type TopicRefLook = (typeof TOPIC_REF_LOOKS)[number];
export const TOPIC_REF_LOOK_DEFAULT: TopicRefLook = "pill";
export const TOPIC_REF_LOOK_TEXT: Record<TopicRefLook, string> = { pill: "胶囊 (推荐)", compact: "紧凑", link: "文字链" };

export type TopicRefHit = { start: number; end: number; id: number };

/** 一段纯文字里的议题引用 (位置指向原文)。 */
export function topicRefs(text: string): TopicRefHit[] {
  if (!text.includes(TOPIC_REF_WORD)) return [];
  return [...text.matchAll(TOPIC_REF_RE)].map((m) => ({ start: m.index, end: m.index + m[0].length, id: Number(m[1]) }));
}

/** 查询串里的号: 去重, 只留合法号, 最多 TOPIC_REF_IDS_MAX 个。 */
export function topicRefIds(raw: string | null | undefined): number[] {
  const out = new Set<number>();
  for (const s of (raw ?? "").split(",")) {
    if (!/^[1-9]\d{0,8}$/.test(s.trim())) continue;
    out.add(Number(s.trim()));
    if (out.size >= TOPIC_REF_IDS_MAX) break;
  }
  return [...out];
}

/** 胶囊里的标题: 超过 TOPIC_REF_TITLE_MAX 个字省略。 */
export const topicRefTitle = (title: string): string => {
  const cs = [...title.trim()];
  return cs.length > TOPIC_REF_TITLE_MAX ? `${cs.slice(0, TOPIC_REF_TITLE_MAX).join("")}…` : cs.join("");
};
