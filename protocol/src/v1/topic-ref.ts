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
// tag: 议题自己打的主分类 (#1838), 没打不给, 两端按标题推断 (topicTagOf)
export type TopicRef = { id: number; room: string; title: string; status: TopicStatus; tag?: string };
export type TopicRefs = { refs: TopicRef[] };
// 具名切点: 消息正文里 议题#号 的画法 (入参 原文片段与号, 结果 渲染节点; core: 胶囊 = 状态图标 + #号 + 标题); 服务端按号解析 (core: 按群读权限过滤)
export const POINT_MESSAGE_TOPICREF = "ui.chat.message.topicref";

// 版式 (#1782 图例; #1838 议题 #25914 Heng_Xin 2026-12-27 点头: 按效果图推荐的 分类块 + 短标题 做默认, 几种版式设置里可选可预览): 两端外观同名同值
// tag = 分类块 + 状态图标 + 短标题 (不显示号, 推荐); dot = 分类点 + 分类名 + 短标题 (更轻);
// pill = 胶囊 (图标 + #号 + 标题); compact = 紧凑 (图标 + #号); link = 行内文字链 (图标 + 议题#号, 状态只靠颜色); 后三种照 #1782 原样
export const TOPIC_REF_LOOKS = ["tag", "dot", "pill", "compact", "link"] as const;
export type TopicRefLook = (typeof TOPIC_REF_LOOKS)[number];
export const TOPIC_REF_LOOK_DEFAULT: TopicRefLook = "tag";
export const TOPIC_REF_LOOK_TEXT: Record<TopicRefLook, string> = { tag: "分类 + 标题 (推荐)", dot: "分类点 + 标题", pill: "#号 + 标题", compact: "紧凑", link: "文字链" };

// 悬浮 (Web) / 长按 (安卓) 卡里显不显示议题内容 (#1838): off 只看标题, 分类, 状态, 所在群 (默认); local 再显示目标与现在, 只用本地已有的 (打开过, 列表里有),
// 本地没有时显示 "点一下加载", 点了才取一次; 悬浮与长按本身永远不发请求 (省 CF)
export const TOPIC_REF_BODIES = ["off", "local"] as const;
export type TopicRefBody = (typeof TOPIC_REF_BODIES)[number];
export const TOPIC_REF_BODY_DEFAULT: TopicRefBody = "off";
export const TOPIC_REF_BODY_TEXT: Record<TopicRefBody, string> = { off: "只看标题与状态", local: "显示目标与现在" };
// 具名切点 (#1838): 悬浮 / 长按卡的画法 (入参 TopicRef 与内容设置, core: 分类, 状态, 所在群, 完整标题, 号, 打开)
export const POINT_MESSAGE_TOPICREF_CARD = "ui.chat.message.topicref.card";
// 具名切点 (#1838): 议题主分类 (入参 标题与议题打的 tag, 结果 分类; core: topicTagOf)
export const POINT_TOPIC_TAG = "topic.tag.infer";

// 主分类 (#1838): 预设四个, 色调是两端共有的 tone 名 (Web TONE / 安卓 chartPalette 同序); 自己写的分类按名字散列取 TOPIC_TAG_SERIES 的一种; 推不出是 未分类 (弱色)
export type TopicTagTone = "primary" | "accent" | "danger" | "amber" | "teal" | "green" | "muted";
export type TopicTag = { name: string; tone: TopicTagTone; preset?: true; auto?: true };
export const TOPIC_TAG_PRESETS: readonly { name: string; tone: TopicTagTone; prefixes: readonly string[]; words: readonly string[] }[] = [
  { name: "新增", tone: "primary", prefixes: ["feat"], words: ["新增"] },
  { name: "改进", tone: "accent", prefixes: ["perf", "refactor", "style"], words: ["优化", "改进"] },
  { name: "修复", tone: "danger", prefixes: ["fix"], words: ["修复", "根治"] },
  { name: "调研", tone: "amber", prefixes: ["research"], words: ["调研", "先出效果图", "图例"] },
];
export const TOPIC_TAG_SERIES: readonly TopicTagTone[] = ["teal", "green", "primary", "amber", "accent"];
export const TOPIC_TAG_NONE = "未分类";
// 约定式提交的类型前缀 (只认这些, 免得把 "API: ..." 这类正常标题切掉)
const PREFIX_RE = /^(feat|fix|perf|refactor|style|research|docs|chore|test|build|ci|revert)(\([^)]*\))?!?\s*[:：]\s*/i;

const toneOfName = (name: string): TopicTagTone => {
  const p = TOPIC_TAG_PRESETS.find((x) => x.name === name);
  if (p) return p.tone;
  let h = 0;
  for (const c of name) h = (h * 31 + (c.codePointAt(0) ?? 0)) >>> 0;
  return TOPIC_TAG_SERIES[h % TOPIC_TAG_SERIES.length]!;
};

/** 议题的主分类 (切点 topic.tag.infer 的 core): 打了的用它; 没打的看标题前缀 (feat / fix / perf ...), 再看标题里的几个词; 都没有是 未分类。 */
export function topicTagOf(title: string, tag?: string | null): TopicTag {
  const own = tag?.trim();
  if (own) return { name: own, tone: toneOfName(own), ...(TOPIC_TAG_PRESETS.some((p) => p.name === own) ? { preset: true as const } : {}) };
  const m = title.trim().match(PREFIX_RE);
  const byPrefix = m ? TOPIC_TAG_PRESETS.find((p) => p.prefixes.includes(m[1]!.toLowerCase())) : undefined;
  const hit = byPrefix ?? [...TOPIC_TAG_PRESETS].reverse().find((p) => p.words.some((w) => title.includes(w)));
  return hit ? { name: hit.name, tone: hit.tone, preset: true, auto: true } : { name: TOPIC_TAG_NONE, tone: "muted", auto: true };
}

// 短标题最多几个字 (#1838)
export const TOPIC_REF_SHORT_MAX = 16;

/** 胶囊里的短标题 (#1838): 去掉 type(scope): 前缀与末尾括号或 (#号), 取第一个 : · , 之前的主题 (至少 4 个字时), 超过 max 个字省略。 */
export function topicShortTitle(title: string, max = TOPIC_REF_SHORT_MAX): string {
  let s = title.trim().replace(PREFIX_RE, "");
  s = s.replace(/\s*\(#\d+\)\s*$/, "").replace(/\s*[(（][^()（）]*[)）]\s*$/, "").trim();
  const cut = s.search(/[:：·,，]/);
  if (cut >= 4) s = s.slice(0, cut).trim();
  if (!s) s = title.trim();
  const cs = [...s];
  return cs.length > max ? `${cs.slice(0, max).join("")}…` : s;
}

/** 悬浮卡里的完整标题: 只去掉 type(scope): 前缀 (类型交给分类块)。 */
export const topicFullTitle = (title: string): string => title.trim().replace(PREFIX_RE, "") || title.trim();

export type TopicRefHit = { start: number; end: number; id: number };

/** 一段纯文字里的议题引用 (位置指向原文)。 */
export function topicRefs(text: string): TopicRefHit[] {
  if (!text.includes(TOPIC_REF_WORD)) return [];
  return [...text.matchAll(TOPIC_REF_RE)].map((m) => ({ start: m.index, end: m.index + m[0].length, id: Number(m[1]) }));
}

// 光秃 #号 (#2063 / #2104, 议题 #28147): 机器人正文落库前, 光秃 #号 正好是本群议题的改写成 议题#N (切点 topic.ref.fix), 群里只出现一条对的
// 不算: 跟在 议题 后的 (已认), 跟在字母数字 / 斜杠 / & / # 后的 (仓库#号, 网址), PR #号 / issue #号 (GitHub); 代码与网址原样跳过
const BARE_RE = /(?<![A-Za-z0-9_/&#]|议题 ?|(?:PR|pr|issue|Issue) ?)#([1-9]\d{0,8})(?![A-Za-z0-9_]|[.-]\d)/g;
const BARE_SKIP_RE = /```[\s\S]*?```|`[^`\n]*`|https?:\/\/\S+/g;
export const TOPIC_BARE_MAX = 20;

/** 正文里光秃 #号 候选 (去重, 按出现顺序, 最多 TOPIC_BARE_MAX 个)。 */
export const bareTopicNums = (text: string): number[] => fixBareTopics(text, () => true).fixed;

/** 把 isTopic 认的光秃 #号 改写成 议题#号 (代码, 网址里的不动); fixed 是改了的号 (去重, 最多 TOPIC_BARE_MAX 个)。 */
export function fixBareTopics(text: string, isTopic: (id: number) => boolean): { text: string; fixed: number[] } {
  if (!text.includes("#")) return { text, fixed: [] };
  const fixed = new Set<number>();
  const fix = (seg: string) =>
    seg.replace(BARE_RE, (m, n: string) => {
      const id = Number(n);
      if ((!fixed.has(id) && fixed.size >= TOPIC_BARE_MAX) || !isTopic(id)) return m;
      fixed.add(id);
      return `${TOPIC_REF_WORD}${m}`;
    });
  let out = "";
  let at = 0;
  for (const k of text.matchAll(BARE_SKIP_RE)) {
    out += fix(text.slice(at, k.index)) + k[0];
    at = k.index + k[0].length;
  }
  out += fix(text.slice(at));
  return { text: out, fixed: [...fixed] };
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
