import { AGENT_FAMILY_LABEL } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@hx/ui/ui/dropdown-menu";
import { Bot, KeyRound, Plus, UserPlus } from "lucide-react";
import { useState } from "react";
import { infoRows, type InfoWho } from "../info/model";
import { openInfo } from "../info/who";
import { AgentConnect } from "./AgentConnect";
import type { Family } from "./connect-model";

/** 群成员的 + (#534, 主人: "在群聊里面接入 Agent, 你直接让用户去点那个加号"): 邀请成员, 接入本地 Agent, 接入云 Agent; 接入 Agent 只有这一个入口。 */
export function AddMenu({ channel, who }: { channel: string; who: InfoWho }) {
  const [family, setFamily] = useState<Family | null>(null);
  const invite = infoRows(who).includes("invite");
  const agents = who.room && !who.dm && !who.memo;
  if (!invite && !agents) return null;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon-xs" variant="ghost" className="text-muted-foreground" aria-label="添加" title="添加" data-add-menu="">
            <Plus />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {invite && (
            <DropdownMenuItem onSelect={() => openInfo(channel, "invite")}>
              <UserPlus />
              邀请成员
            </DropdownMenuItem>
          )}
          {agents && (
            <>
              <DropdownMenuItem onSelect={() => setFamily("local")} data-add-agent="local">
                <KeyRound />
                接入{AGENT_FAMILY_LABEL.local}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setFamily("cloud")} data-add-agent="cloud">
                <Bot />
                接入{AGENT_FAMILY_LABEL.cloud}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {family && <AgentConnect channel={channel} family={family} open onClose={() => setFamily(null)} canPoll={who.accountOwner} />}
    </>
  );
}
