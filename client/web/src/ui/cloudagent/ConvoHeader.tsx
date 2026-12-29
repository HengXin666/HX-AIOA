import type { CloudAccount, CloudAccountQuota, CloudAgentProject } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Braces, Info } from "lucide-react";
import { PageHeader } from "../kit/Panes";
import { AccountAvatar } from "./Avatar";
import { faceShown } from "../../core/avatar-state-model";
import { NotifyToggle } from "./NotifyToggle";
import { QuotaBadge } from "./Quota";
import { SessionPicker } from "./SessionPicker";
import { StatusDot } from "./Status";
import type { StreamState } from "./stream";

// 云 Agent 对话页页头: 账号头像与名字, 连接状态与额度, 提醒铃, 会话下拉, 账号信息
export function ConvoHeader({
  gateway,
  account,
  quota,
  stream,
  busy,
  projects,
  session,
  liveText,
  onSession,
  onDelete,
  onNew,
  back,
  onInfo,
  onRaw,
}: {
  gateway: string;
  account: CloudAccount;
  quota?: CloudAccountQuota | null;
  stream: StreamState;
  busy: boolean;
  projects: CloudAgentProject[] | null;
  session: string;
  liveText?: string;
  onSession: (id: string) => void;
  onDelete: (p: CloudAgentProject) => Promise<void>;
  onNew: () => void;
  back?: () => void;
  onInfo?: () => void;
  /** 打开原始记录抽屉 (#2120 三); 没有会话时不给 */
  onRaw?: () => void;
}) {
  return (
    <PageHeader
      back={back}
      title={
        <span className="flex min-w-0 items-center gap-2">
          <AccountAvatar accountId={account.id} shown={faceShown(account)} mood={busy ? "working" : "idle"} size={28} />
          <span className="truncate">{account.name || account.email}</span>
        </span>
      }
      sub={
        <span className="flex items-center gap-2">
          <StatusDot tone={stream === "live" ? "success" : "muted"} live={stream === "live"}>
            {stream === "live" ? "实时" : stream === "connecting" ? "连接中" : "回调"}
          </StatusDot>
          <QuotaBadge q={quota} />
          {account.email && account.email !== account.name && <span className="truncate">{account.email}</span>}
        </span>
      }
      actions={
        <>
          <NotifyToggle gateway={gateway} />
          <SessionPicker projects={projects} session={session} liveText={liveText} onSession={onSession} onDelete={onDelete} onNew={onNew} />
          {onRaw && (
            <Button size="icon-sm" variant="ghost" aria-label="原始记录" title="原始记录 (网关原文)" onClick={onRaw}>
              <Braces />
            </Button>
          )}
          {onInfo && (
            <Button size="icon-sm" variant="ghost" aria-label="账号信息" onClick={onInfo}>
              <Info />
            </Button>
          )}
        </>
      }
    />
  );
}
