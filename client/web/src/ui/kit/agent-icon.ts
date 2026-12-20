import { AGENT_GLYPH, CUSTOM_GLYPHS, GITHUB_GLYPH, TOPIC_GLYPHS } from "@hx-aioa/protocol";
import { createLucideIcon, type LucideIcon } from "lucide-react";

const glyph = (name: string, paths: readonly string[]) => createLucideIcon(name, paths.map((d, i) => ["path", { d, key: `a${i}` }] as const));

// 表示 Agent 的图标 (#569), 用法同 lucide-react 图标; 不要再用 Bot
export const AgentIcon = glyph("agent", AGENT_GLYPH);
// GitHub (#846): Lucide 1.x 没有品牌图标, 与安卓同一个标志; 仓库目录与工作区仍是 FolderGit2
export const GithubIcon = glyph("github", GITHUB_GLYPH);
// 议题一族 (#846, 协议 FN_ICON): 议题, 开议题, 放进议题, 结议题; 不要再借群的 MessagesSquare
export const TopicIcon = glyph("topic", TOPIC_GLYPHS.topic);
export const TopicNewIcon = glyph("topic-new", TOPIC_GLYPHS["topic-new"]);
export const TopicPutIcon = glyph("topic-put", TOPIC_GLYPHS["topic-put"]);
export const TopicDoneIcon = glyph("topic-done", TOPIC_GLYPHS["topic-done"]);

// 名字 -> 自绘图标 (协议 CUSTOM_GLYPHS 全部): 按名字画图标的地方 (系统发送者头像 #859) 先查这里, 不在再找 lucide-react
const BY_NAME: Readonly<Record<string, LucideIcon>> = {
  ...Object.fromEntries(Object.entries(CUSTOM_GLYPHS).map(([n, p]) => [n, glyph(n, p)])),
  agent: AgentIcon,
  github: GithubIcon,
  topic: TopicIcon,
  "topic-new": TopicNewIcon,
  "topic-put": TopicPutIcon,
  "topic-done": TopicDoneIcon,
};
export const customIcon = (name: string): LucideIcon | undefined => (Object.hasOwn(BY_NAME, name) ? BY_NAME[name] : undefined);
