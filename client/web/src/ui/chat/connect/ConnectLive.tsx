import { CONNECT_LIVE_EMPTY, CONNECT_LIVE_OPEN, CONNECT_LIVE_TITLE, cloudQuotaChip, connectTargetPath, connectTargetStatus, type CloudAccountQuota, type CloudQuotaChip, type ConnectTarget, type CtxGrantTarget } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Spin } from "@hx/ui/ui/spin";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { caMessages, caWorkspace } from "../../../core/cloud-agent";
import { KitLoading, KitQuiet, KitRow, KitRowGroup, type KitBadge } from "../../kit";
import { AccountAvatar } from "../../cloudagent/Avatar";
import { toRows } from "../../cloudagent/chatRows";
import { CaMessageRow, type CaRowActions } from "../../cloudagent/Messages";
import { AccountQuota } from "../../cloudagent/Quota";
import { useAccountQuotas, type QuotaKey } from "../../cloudagent/quotaQueue";

// 等待接入时每隔多久重读对话 (#647): 网关没有推送给这里, 读一次很轻; 额度不跟这个节奏, 按插件的缓存与刷新 (#653)
const POLL_MS = 2500;
const NOOP: CaRowActions = { onReply: () => undefined, onForward: () => undefined, onSelect: () => undefined };
const BUSY = new Set(["working", "busy"]);

export const quotaKeyOf = (t: { gateway: string; accountId?: string }): QuotaKey | undefined => (t.accountId ? { gw: t.gateway, id: t.accountId } : undefined);

/** 切点 ui.connect.quota (#653): 账号的剩余额度, 与云 Agent 插件同一算法 (协议 cloudQuotaChip); 有字时是行上的标签, 读中是行内骨架。没绑账号的 Agent 取不到额度。 */
export function connectQuota(key: QuotaKey | undefined, quotas: Record<string, CloudAccountQuota | null | undefined>): { chip: CloudQuotaChip; q: CloudAccountQuota | null | undefined; badge?: KitBadge; value?: ReactNode } {
  const q = key ? quotas[`${key.gw}/${key.id}`] : null;
  const chip = cloudQuotaChip(q);
  return chip.state === "loading" ? { chip, q, value: <KitLoading inline label={chip.text} /> } : { chip, q, badge: { text: chip.text, tone: chip.tone } };
}

/** 账号头像右下的状态点: 工作中蓝, 有未读黄, 空闲不画。 */
export function StatusAvatar({ accountId, status, size = 32 }: { accountId: string; status?: string; size?: number }) {
  const dot = BUSY.has(status ?? "") ? "bg-sem-info" : status === "unread" ? "bg-sem-warning" : "";
  return (
    <span className="relative inline-flex shrink-0">
      <AccountAvatar accountId={accountId} size={size} />
      {dot && <span aria-label={connectTargetStatus(status)} className={`absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full ring-2 ring-background ${dot}`} />}
    </span>
  );
}

/**
 * 切点 ui.connect.live (#647 #653, 同安卓 ConnectLive): 自动接入后等待; 顶部一条账号条 (头像带状态点, 名称, 网关 · 分组, 状态与额度标签, 点开看每项额度),
 * 下面整块是接入对话的实时消息, 可跳到云 Agent 里的完整对话; Agent 登录后窗口照旧换成 "已接入"。
 */
export function ConnectLive({ target, pick, name, onOpen }: { target: CtxGrantTarget; pick?: ConnectTarget; name: string; onOpen: (path: string[]) => void }) {
  const [msgs, setMsgs] = useState<Awaited<ReturnType<typeof caMessages>> | null>(null);
  const [status, setStatus] = useState(pick?.status);
  const box = useRef<HTMLDivElement>(null);
  const key = quotaKeyOf(target);
  const quotas = useAccountQuotas(key ? [key] : [], key);
  const t = { gateway: target.gateway, agentId: target.agentId, ...(target.accountId ? { accountId: target.accountId } : {}), ...(target.projectId ? { projectId: target.projectId } : {}) };
  useEffect(() => {
    let on = true;
    // 消息与状态随轮询刷新
    const read = () => {
      void caMessages(t, 30).then((m) => on && setMsgs(m), () => undefined);
      void caWorkspace(target.gateway).then((w) => on && setStatus(w.agents.find((a) => a.id === target.agentId)?.status), () => undefined);
    };
    read();
    const id = setInterval(read, POLL_MS);
    return () => {
      on = false;
      clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target.gateway, target.accountId, target.projectId]);
  const rows = msgs ? toRows(msgs) : [];
  useEffect(() => {
    box.current?.scrollTo({ top: box.current.scrollHeight });
  }, [rows.length]);
  const quota = connectQuota(key, quotas);
  const busy = BUSY.has(status ?? "");
  const badges: KitBadge[] = [{ text: connectTargetStatus(status), tone: busy ? "primary" : status === "unread" ? "warning" : "muted", live: busy }, ...(quota.badge ? [quota.badge] : [])];
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3" data-connect-live="">
      <div className="rounded-xl bg-muted/40 px-2" data-connect-live-account="" data-connect-quota={quota.chip.state}>
        <KitRowGroup inset={false}>
          <KitRow
            title={name || pick?.label || target.agentId}
            sub={[pick?.gatewayName, pick?.groupName, pick?.accountEmail].filter(Boolean).join(" · ") || undefined}
            media={<StatusAvatar accountId={target.accountId ?? target.agentId} status={status} size={36} />}
            value={quota.value}
            badges={badges}
            open={key ? <div className="px-2 pb-3"><AccountQuota q={quota.q} /></div> : undefined}
          />
        </KitRowGroup>
      </div>
      <div className="flex items-center gap-2 px-1 text-xs text-muted-foreground">
        <Spin size="sm" />
        <span className="flex-1">{CONNECT_LIVE_TITLE} · 正在等待接入</span>
        <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => onOpen(connectTargetPath(target))} data-connect-live-open="">
          {CONNECT_LIVE_OPEN}
        </Button>
      </div>
      <div ref={box} className="min-h-[18rem] max-h-[28rem] flex-1 overflow-y-auto" data-connect-live-messages="">
        {msgs === null ? <KitLoading rows={3} /> : rows.length ? rows.map((r) => <CaMessageRow key={r.id} r={r} agent={pick?.label ?? ""} accountId={target.accountId ?? ""} myId="" myName="我" act={NOOP} selecting={false} selected={false} />) : <KitQuiet>{CONNECT_LIVE_EMPTY}</KitQuiet>}
      </div>
    </div>
  );
}
