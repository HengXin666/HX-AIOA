import type { CtxChatBot } from "@hx-aioa/protocol";
import { Item, ItemContent, ItemDescription, ItemTitle } from "@hx/ui/ui/item";
import { useUser } from "../../app/hooks";
import { MY_LOCAL_AGENT, myExtLine } from "./agent-kinds";

/** 群资料本地 Agent 段的第一行: 我的本地 Agent 在不在读这个群; 接入在输入卡 + 菜单 (#534), 这里不另放入口。 */
export function MyLocalAgent({ bots }: { bots: readonly CtxChatBot[] | undefined }) {
  const me = useUser();
  return (
    <Item size="sm" variant="muted" className="-mx-2" data-my-ext="">
      <ItemContent>
        <ItemTitle>{MY_LOCAL_AGENT}</ItemTitle>
        <ItemDescription lines={2}>{myExtLine(bots, me?.id)}</ItemDescription>
      </ItemContent>
    </Item>
  );
}
