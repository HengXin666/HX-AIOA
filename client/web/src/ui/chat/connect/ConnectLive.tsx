import { CONNECT_LIVE_EMPTY, CONNECT_LIVE_OPEN, CONNECT_LIVE_TITLE, connectTargetPath, connectTargetStatus, type ConnectTarget, type CtxGrantTarget, type CloudAccountQuota } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Spin } from "@hx/ui/ui/spin";
import { useEffect, useRef, useState } from "react";
import { caAccountQuota, caMessages, caWorkspace } from "../../../core/cloud-agent";
import { KitQuiet } from "../../kit";
import { AccountAvatar } from "../../cloudagent/Avatar";
import { toRows } from "../../cloudagent/chatRows";
import { CaMessageRow, type CaRowActions } from "../../cloudagent/Messages";
import { AccountQuota } from "../../cloudagent/Quota";

// 等待接入时每隔多久重读对话 (#647): 网关没有推送给这里, 读一次很轻
const POLL_MS = 2500;
const NOOP: CaRowActions = { onReply: () => undefined, onForward: () => undefined, onSelect: () => undefined };

/** 切点 ui.connect.live (#647, 同安卓 ConnectLive): 自动接入后等待, 就地看账号状态, 剩余额度与接入对话的实时消息, 可跳到云 Agent 里的完整对话; Agent 登录后窗口照旧换成 "已接入"。 */
export function ConnectLive({ target, pick, name, onOpen }: { target: CtxGrantTarget; pick?: ConnectTarget; name: string; onOpen: (path: string[]) => void }) {
  const [msgs, setMsgs] = useState<Awaited<ReturnType<typeof caMessages>> | null>(null);
  const [quota, setQuota] = useState<CloudAccountQuota | null | undefined>(undefined);
  const [status, setStatus] = useState(pick?.status);
  const box = useRef<HTMLDivElement>(null);
  const t = { gateway: target.gateway, agentId: target.agentId, ...(target.accountId ? { accountId: target.accountId } : {}), ...(target.projectId ? { projectId: target.projectId } : {}) };
  useEffect(() => {
    let on = true;
    // 消息, 状态与额度一起随轮询刷新
    const read = () => {
      void caMessages(t, 30).then((m) => on && setMsgs(m), () => undefined);
      void caWorkspace(target.gateway).then((w) => on && setStatus(w.agents.find((a) => a.id === target.agentId)?.status), () => undefined);
      if (target.accountId) void caAccountQuota(target.gateway, target.accountId).then((q) => on && setQuota(q), () => on && setQuota((x) => x ?? null));
      else setQuota(null);
    };
    read();
    const id = setInterval(read, POLL_MS);
    return () => {
      on = false;
      clearInterval(id);
    };
  }, [target.gateway, target.accountId, target.projectId]);
  const rows = msgs ? toRows(msgs) : [];
  useEffect(() => {
    box.current?.scrollTo({ top: box.current.scrollHeight });
  }, [rows.length]);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_13.5rem] gap-3" data-connect-live="">
      <section className="flex min-h-0 flex-col rounded-xl border border-border/70">
        <header className="flex items-center gap-2 border-b border-border/70 px-3 py-2 text-xs text-muted-foreground">
          <Spin size="sm" />
          <span className="flex-1">{CONNECT_LIVE_TITLE} · 正在等待接入</span>
          <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => onOpen(connectTargetPath(target))}>{CONNECT_LIVE_OPEN}</Button>
        </header>
        <div ref={box} className="max-h-[22rem] min-h-[10rem] overflow-y-auto px-2 py-2" data-connect-live-messages="">
          {msgs === null ? <div className="flex justify-center py-6"><Spin size="md" /></div> : rows.length ? rows.map((r) => <CaMessageRow key={r.id} r={r} agent={pick?.label ?? ""} accountId={target.accountId ?? ""} myId="" myName="我" act={NOOP} selecting={false} selected={false} />) : <KitQuiet>{CONNECT_LIVE_EMPTY}</KitQuiet>}
        </div>
      </section>
      <aside className="flex flex-col gap-2 rounded-xl border border-border/70 bg-muted/20 p-3 text-xs" data-connect-live-account="">
        <div className="flex items-center gap-2">
          <AccountAvatar accountId={target.accountId ?? target.agentId} size={36} />
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{name || pick?.label || target.agentId}</p>
            <p className="truncate text-muted-foreground">{[pick?.gatewayName, pick?.groupName].filter(Boolean).join(" · ")}</p>
          </div>
        </div>
        <div className="flex justify-between gap-2"><span className="text-muted-foreground">状态</span><span>{connectTargetStatus(status)}</span></div>
        <AccountQuota q={quota} />
      </aside>
    </div>
  );
}
