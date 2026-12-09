import { Button } from "@hx/ui/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { Plus, UserPlus } from "lucide-react";
import { AgentIcon } from "../../kit";
import { useState } from "react";
import { infoRows, isGroupChat, type InfoWho } from "../info/model";
import { openInfo } from "../info/who";
import { CONNECT_AGENT } from "../agent-kinds";
import { AgentConnect } from "./AgentConnect";

const plus = (onClick?: () => void) => (
  <Button size="icon-xs" variant="ghost" className="text-muted-foreground" aria-label="添加" title="添加" data-add-menu="" onClick={onClick}>
    <Plus />
  </Button>
);

/** 群成员的 + (#534, 主人: "在群聊里面接入 Agent, 你直接让用户去点那个加号"): 邀请成员与接入 Agent (会话输入卡 + 也能接, #565); 只能接 Agent 时直接打开接入窗口。 */
export function AddMenu({ channel, who }: { channel: string; who: InfoWho }) {
  const [open, setOpen] = useState(false);
  const invite = infoRows(who).includes("invite");
  const agents = isGroupChat(who);
  if (!invite && !agents) return null;
  return (
    <>
      {invite ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>{plus()}</DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => openInfo(channel, "invite")}>
              <UserPlus />
              邀请成员
            </DropdownMenuItem>
            {agents && (
              <DropdownMenuItem onSelect={() => setOpen(true)} data-add-agent="">
                <AgentIcon />
                {CONNECT_AGENT}
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        plus(() => setOpen(true))
      )}
      {open && <AgentConnect channel={channel} onClose={() => setOpen(false)} canPoll={who.accountOwner} />}
    </>
  );
}
