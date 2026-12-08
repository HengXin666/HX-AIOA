import type { SenderMeta } from "@hx-aioa/protocol";
import { Item, ItemContent, ItemDescription, ItemGroup, ItemMedia, ItemMeta, ItemTitle, ItemTrigger } from "@hx/ui/ui/item";
import { ChevronRight } from "lucide-react";
import { useEffect, useState } from "react";
import { useFaces } from "../../app/hooks";
import { faces } from "../../core/faces";
import { ago } from "../chat/agent-status";
import { hasFace, SenderEditDialog, SenderFace, senderName } from "../chat/SenderEdit";
import { Group } from "./parts";

const FACE_PX = 32;

/**
 * 系统发送者 (#416, 对照安卓 settings/SystemSendersPage.kt): 服务端自己发消息用的来源 (第一次发言自动登记), 以及现有云 Agent 的发言身份。
 * 点一行改名, 换头像; 已移出的 Agent 不列。
 */
export default function Senders() {
  useFaces();
  const [editing, setEditing] = useState<string | null>(null);
  useEffect(() => void faces.refresh(), []);
  const all = faces.list();
  const system = all.filter((s) => !s.agent);
  const agents = all.filter((s) => s.agent);
  return (
    <>
      <Group title="系统发送者">
        <p className="text-xs text-muted-foreground">服务端的通知, 提醒, 同步都以这些身份发言; 新的第一次发言时自动出现在这里。改名后新消息按新名字发, 旧消息也按新名字显示。</p>
        {system.length ? <Rows list={system} open={setEditing} /> : <p className="text-sm text-muted-foreground">还没有系统发送者</p>}
      </Group>
      {agents.length > 0 && (
        <Group title="云 Agent">
          <p className="text-xs text-muted-foreground">现在接在群里的 Agent; 这里改的名字就是 Agent 设置里的名字, 移出群后不再列出。</p>
          <Rows list={agents} open={setEditing} />
        </Group>
      )}
      <SenderEditDialog sid={editing} onClose={() => setEditing(null)} />
    </>
  );
}

function Rows({ list, open }: { list: SenderMeta[]; open: (sid: string) => void }) {
  // 没设头像的行留同宽空位, 名字仍对齐; 整组都没有就不留
  const lead = list.some(hasFace);
  return (
    <ItemGroup className="-mx-2">
      {list.map((s) => (
        <Item key={s.sid} size="sm">
          {lead && (
            <ItemMedia className="w-8">
              <SenderFace s={s} size={FACE_PX} />
            </ItemMedia>
          )}
          <ItemContent>
            <ItemTitle>
              <ItemTrigger onClick={() => open(s.sid)}>{senderName(s)}</ItemTrigger>
            </ItemTitle>
            <ItemDescription lines={1}>{s.alias ? `默认名 ${s.name} · ${s.sid}` : s.sid}</ItemDescription>
          </ItemContent>
          <ItemMeta className="flex-row items-center gap-1">
            {s.last > 0 && <span className="text-xs text-muted-foreground">{ago(s.last)}</span>}
            <ChevronRight className="size-3.5 text-muted-foreground" />
          </ItemMeta>
        </Item>
      ))}
    </ItemGroup>
  );
}
