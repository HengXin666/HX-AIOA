import type { CtxChatBot } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Item, ItemActions, ItemContent, ItemDescription, ItemTitle } from "@hx/ui/ui/item";
import { KeyRound } from "lucide-react";
import { useUser } from "../../app/hooks";
import { nav } from "../../app/router";
import { MY_LOCAL_AGENT, issueArg, myExtLine } from "./agent-kinds";

/** 群资料本地 Agent 段的第一行: 我的本地 Agent 在不在读这个群, 一键去颁发 (范围预填本群)。 */
export function MyLocalAgent({ channel, bots }: { channel: string; bots: readonly CtxChatBot[] | undefined }) {
  const me = useUser();
  return (
    <Item size="sm" variant="muted" className="-mx-2" data-my-ext="">
      <ItemContent>
        <ItemTitle>{MY_LOCAL_AGENT}</ItemTitle>
        <ItemDescription lines={2}>{myExtLine(bots, me?.id)}</ItemDescription>
      </ItemContent>
      <ItemActions reveal="always">
        <Button size="xs" variant="outline" onClick={() => nav("me", "ctx", issueArg(channel))} data-my-ext-issue="">
          <KeyRound />
          颁发
        </Button>
      </ItemActions>
    </Item>
  );
}
