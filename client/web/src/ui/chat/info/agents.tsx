import type { ChatMeta } from "@hx-aioa/protocol";
import { AgentList } from "../AgentList";
import type { InfoWho } from "./model";

/** 子页 agents (#591): 群里的 Agent, 页头已是标题; 与右栏 Agent 段是同一个件 (AgentList), 行与菜单处处一样, 这里只是视口更高。 */
export function AgentsPage({ meta, who }: { meta: ChatMeta; who: InfoWho }) {
  return <AgentList channel={meta.channel} who={who} variant="page" />;
}
