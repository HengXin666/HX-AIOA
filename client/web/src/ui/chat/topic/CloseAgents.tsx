import { CTX_MENTION_PREFIX, type CtxChatBot, type TopicAgentRelease } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { ctx } from "../../../core/ctx";
import { kitToast } from "../../kit";

// 结议题时议题里接入的 Agent (#881): 一起删除, 或回到群里待命 (同一令牌与网关账号, 范围放宽到群, 下一次群里 @ 时新开对话)
export const RELEASE_LABEL: Record<TopicAgentRelease, string> = { room: "回到群里", revoke: "一起删除" };
export const RELEASE_DEFAULT: TopicAgentRelease = "room";
const RELEASE_ORDER: TopicAgentRelease[] = ["room", "revoke"];
export const RELEASE_HINT = "回到群里: 同一个 Agent 与额度, 能读整个群, 下次在群里 @ 它时重新说明场景; 一起删除: 吊销它。";

/** 我能替它选的: 我接入的, 或我是群主。 */
export const releasable = (bots: readonly CtxChatBot[] | undefined, topic: number, me: string | undefined, owner: boolean): CtxChatBot[] =>
  (bots ?? []).filter((b) => b.topic === topic && (owner || b.issuer.id === me));

export function CloseAgents({ agents, picks, onPick }: { agents: CtxChatBot[]; picks: Record<string, TopicAgentRelease>; onPick: (id: string, a: TopicAgentRelease) => void }) {
  if (!agents.length) return null;
  return (
    <span className="flex flex-col gap-1.5" data-topic-close-agents="">
      <span className="text-xs text-muted-foreground">议题里的 Agent: {RELEASE_HINT}</span>
      {agents.map((b) => (
        <span key={b.id} className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-sm text-foreground">{b.name}</span>
          {RELEASE_ORDER.map((a) => (
            <Button key={a} type="button" size="sm" variant={(picks[b.id] ?? RELEASE_DEFAULT) === a ? (a === "revoke" ? "destructive" : "secondary") : "ghost"} aria-pressed={(picks[b.id] ?? RELEASE_DEFAULT) === a} onClick={() => onPick(b.id, a)} data-release={a}>
              {RELEASE_LABEL[a]}
            </Button>
          ))}
        </span>
      ))}
    </span>
  );
}

/** 结完议题后逐个处理; 失败的提示原因, 不影响别的。 */
export async function releaseAll(channel: string, agents: CtxChatBot[], picks: Record<string, TopicAgentRelease>): Promise<void> {
  for (const b of agents) {
    const a = picks[b.id] ?? RELEASE_DEFAULT;
    await ctx.releaseBot(channel, b.id.slice(CTX_MENTION_PREFIX.length), a).catch((e: unknown) => kitToast.error(`${b.name}: ${e instanceof Error ? e.message : String(e)}`));
  }
}
