import { agentAccess, PATH_CHAT_AGENT } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { ConfirmDialog } from "@hx/ui/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@hx/ui/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@hx/ui/ui/tabs";
import { LogOut } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { usePresence } from "../../app/hooks";
import { api, fill } from "../../core/auth";
import { chats } from "../../core/chats";
import { oneTime } from "../../core/onboard-cache";
import { AccessPanel } from "./access/AccessPanel";
import { AgentBasics, SaveState, useAutoSave } from "./access/AgentBasics";
import { AgentRunsTab } from "./access/AgentRunsTab";
import { AgentFace } from "./AgentFace";
import { agentStatus } from "./agent-status";

const TICK_MS = 15_000;
const keep = (e: Event) => e.preventDefault();
export type AgentTab = "access" | "settings" | "runs";

/**
 * 定时巡群的云 Agent的设置 (#185 #201): 居中弹窗, 只能点关闭按钮关 (点遮罩, Esc 都不关, 免得误触丢了只显示一次的接入语)。
 * 按来源找 Agent: 重新接入换了 keyId 窗口也不关。接入 (步骤, 中间态, 接入语, 重新接入), 设置 (实时保存), 运行与数据。
 */
export function AgentPage({ channel, sourceId, tab: initial = "access", onClose }: { channel: string; sourceId: string; tab?: AgentTab; onClose: () => void }) {
  const meta = chats.meta(channel);
  const index = meta?.agents?.findIndex((a) => a.sourceId === sourceId) ?? -1;
  const a = index >= 0 ? meta!.agents![index]! : undefined;
  const pres = usePresence(channel);
  const [tab, setTab] = useState<AgentTab>(initial);
  const [now, setNow] = useState(Date.now);
  const { save, patch } = useAutoSave(channel, a?.keyId ?? "");

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, []);
  // 真被移出 (别的设备上) 才关
  useEffect(() => {
    if (meta && !a) onClose();
  }, [meta, a, onClose]);
  if (!a) return null;

  const listening = pres.listening.some((l) => l.id === a.keyId);
  const st = agentStatus(a, listening, now);
  const acc = agentAccess(a, now, listening, channel);
  const flagged = acc.issues.filter((i) => i.level !== "info").length;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent onInteractOutside={keep} onPointerDownOutside={keep} onEscapeKeyDown={keep} className="flex max-h-[90dvh] w-full flex-col gap-0 p-0 sm:max-w-3xl">
        <DialogHeader className="border-b border-border p-4 pr-12">
          <div className="flex items-center gap-3">
            <span className="scale-125 pl-1">
              <AgentFace sourceId={a.sourceId} name={a.name} />
            </span>
            <div className="min-w-0 flex-1 pl-2 text-left">
              <DialogTitle className="truncate">{a.name}</DialogTitle>
              <DialogDescription className="truncate">{st.line}</DialogDescription>
            </div>
            <Badge variant="outline" dot={st.dot}>
              {st.label}
            </Badge>
          </div>
        </DialogHeader>
        <Tabs value={tab} onValueChange={(v) => setTab(v as AgentTab)} className="flex min-h-0 flex-1 flex-col gap-0">
          <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2">
            <TabsList>
              <TabsTrigger value="access">
                接入
                {flagged > 0 && <span className={`ml-1 size-1.5 rounded-full ${acc.level === "error" ? "bg-destructive" : "bg-warning"}`} aria-label={`${flagged} 项要处理`} />}
              </TabsTrigger>
              <TabsTrigger value="settings">设置</TabsTrigger>
              <TabsTrigger value="runs">运行与数据</TabsTrigger>
            </TabsList>
            {tab === "settings" && <SaveState save={save} />}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            <TabsContent value="access" className="mt-0">
              <AccessPanel channel={channel} a={a} listening={listening} now={now} onSettings={() => setTab("settings")} />
            </TabsContent>
            <TabsContent value="settings" className="mt-0">
              <AgentBasics channel={channel} a={a} patch={(p) => void patch(p)} />
            </TabsContent>
            <TabsContent value="runs" className="mt-0">
              <AgentRunsTab channel={channel} a={a} now={now} onLeave={onClose} />
            </TabsContent>
          </div>
        </Tabs>
        <DialogFooter className="border-t border-border p-3 sm:justify-between">
          <ConfirmDialog
            trigger={
              <Button variant="ghost" size="sm" className="text-destructive">
                <LogOut />
                移出本群
              </Button>
            }
            title={`移出 ${a.name}?`}
            description="它的密钥会立即作废, 已发的消息保留。"
            confirmLabel="移出"
            tone="destructive"
            onConfirm={() =>
              api(fill(PATH_CHAT_AGENT, channel, a.keyId), { method: "DELETE" }).then(() => {
                oneTime.drop(a.sourceId);
                toast.success(`已移出 ${a.name}`);
                onClose();
              }, (e: unknown) => toast.error(e instanceof Error ? e.message : String(e)))
            }
          />
          <Button size="sm" onClick={onClose}>
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
