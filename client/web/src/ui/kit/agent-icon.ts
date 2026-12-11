import { AGENT_GLYPH } from "@hx-aioa/protocol";
import { createLucideIcon } from "lucide-react";

// 表示 Agent 的图标 (#569), 用法同 lucide-react 图标; 不要再用 Bot
export const AgentIcon = createLucideIcon("agent", AGENT_GLYPH.map((d, i) => ["path", { d, key: `a${i}` }] as const));
