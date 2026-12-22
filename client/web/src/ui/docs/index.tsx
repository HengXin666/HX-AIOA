import type { AreaProps } from "../Shell";
import AgentOps from "./AgentOps";

// 文档栏 #/docs/<页> (#1042): 给人看的说明页; 现在只有 Agent 能力 (#/docs/agent/<分组>), 别的段也落到它
export default function DocsArea({ loc }: AreaProps) {
  return <AgentOps seg={loc.path[1]} />;
}
