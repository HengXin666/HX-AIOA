import type { CloudAccount, CloudAccountQuota, CloudProxy, CloudRun } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { Pencil, RefreshCw, Shuffle } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import * as ca from "../../core/cloud-agent";
import { AccountAvatar } from "./Avatar";
import { AccountQuota } from "./Quota";
import { RunStatus, StatusPill } from "./Status";
import { statusTone, when } from "./util";
import { KitLoading } from "../kit";
import { KitCopy } from "../kit/feedback";
import { KIT_AVATAR_PX, KitEntityHead, KIT_ENTITY_FACE } from "../kit";

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5 rounded-xl border border-border/70 bg-card/60 p-3">
      <div className="flex items-center justify-between">
        <h3 className="text-[11px] font-semibold tracking-wide text-muted-foreground">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

const proxyText = (p: CloudProxy) => (p.mode === "direct" ? "直连 (没有绑定代理)" : `${p.mode} ${p.host ?? ""}${p.port ? `:${p.port}` : ""}`);

// 右栏: 当前账号的身份 (资料头 KitEntityHead, #535), 套餐与额度, 出口 IP (可随机换一个可用的), 本账号最近的回复情况。对照云端的信息栏
export function AccountInfo({
  gateway,
  account,
  quota,
  quotaWhy,
  onRefreshQuota,
  proxyRev,
  onRotate,
  runs,
  onOpenRun,
  onFace,
}: {
  gateway: string;
  account: CloudAccount;
  quota: CloudAccountQuota | null | undefined;
  // 取不到时的原因 (超时, 网关回错), 放进出错块
  quotaWhy?: string;
  onRefreshQuota: () => void;
  proxyRev: number;
  onRotate: () => Promise<void>;
  runs: CloudRun[];
  onOpenRun: (r: CloudRun) => void;
  // 点头像开换头像窗口 (ui/people/AvatarPickDialog.tsx, #2123)
  onFace: () => void;
}) {
  const [proxy, setProxy] = useState<CloudProxy | null | undefined>(undefined);
  const [rotating, setRotating] = useState(false);
  useEffect(() => {
    setProxy(undefined);
    void ca.caProxy(gateway, account.id).then(setProxy, () => setProxy(null));
  }, [gateway, account.id, proxyRev]);
  const rotate = async () => {
    setRotating(true);
    await onRotate();
    setRotating(false);
  };
  const mine = runs.filter((r) => r.accountId === account.id).slice(0, 5);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
      <div className="flex flex-col gap-3 rounded-xl border border-border/70 bg-card/60 p-3">
        <KitEntityHead
          avatar={
            <button type="button" title="换头像" aria-label="换头像" onClick={onFace} className="group/av relative rounded-full transition-transform hover:scale-105">
              <AccountAvatar accountId={account.id} gateway={gateway} size={KIT_AVATAR_PX[KIT_ENTITY_FACE.card]} />
              <span className="absolute -bottom-0.5 -right-0.5 flex size-5 items-center justify-center rounded-full border border-border bg-background text-muted-foreground opacity-0 shadow-sm transition-opacity group-hover/av:opacity-100 [&_svg]:size-3">
                <Pencil />
              </span>
            </button>
          }
          name={account.name}
          sub={`ID ${account.id}`}
          tags={<StatusPill tone={statusTone(account.status)}>{account.status}</StatusPill>}
        />
        {account.sessionTitle && <span className="truncate text-xs text-muted-foreground">当前会话: {account.sessionTitle}</span>}
        {account.email && <KitCopy field value={account.email} size="sm" />}
      </div>
      <Section
        title="套餐与额度"
        action={
          <Button size="icon-xs" variant="ghost" aria-label="刷新额度" onClick={onRefreshQuota}>
            <RefreshCw />
          </Button>
        }
      >
        <AccountQuota q={quota} why={quotaWhy} onRetry={onRefreshQuota} />
      </Section>
      <Section title="出口 IP">
        <p className="text-xs text-foreground">{proxy === undefined ? <KitLoading inline label="正在读取出口 IP" /> : proxy === null ? "取不到当前代理" : proxyText(proxy)}</p>
        <Button size="sm" variant="outline" disabled={rotating} onClick={() => void rotate()}>
          <Shuffle />
          {rotating ? "探测可用节点中" : "随机换一个可用 IP"}
        </Button>
      </Section>
      {mine.length > 0 && (
        <Section title="最近的回复">
          {mine.map((r) => (
            <button key={r.messageId} type="button" onClick={() => onOpenRun(r)} className="flex items-start gap-2 rounded-md px-1 py-1 text-left hover:bg-muted">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs text-foreground">{r.text}</span>
                <span className="block truncate text-[11px] text-muted-foreground">
                  {when(r.at)}
                  {r.error ? ` · ${r.error}` : ""}
                </span>
              </span>
              <RunStatus status={r.status} />
            </button>
          ))}
        </Section>
      )}
    </div>
  );
}
