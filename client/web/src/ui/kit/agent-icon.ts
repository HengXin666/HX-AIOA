import { AGENT_GLYPH, GITHUB_GLYPH, TOPIC_GLYPHS } from "@hx-aioa/protocol";
import { createLucideIcon } from "lucide-react";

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
