import type { CloudAccount, CloudAccountQuota, CloudProxy, CloudRun } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { CopyField } from "@hx/ui/ui/copy-field";
import { Dices, RefreshCw, Shuffle } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { toast } from "sonner";
import * as ca from "../../core/cloud-agent";
import { AVATAR_CHOICES, AccountAvatar, AvatarFace, lookOf, setAvatarSeed, useAvatarSeed } from "./Avatar";
import { AccountQuota } from "./Quota";
import { RUN_TEXT, RUN_TONE } from "./runs";
import { err, statusTone, when } from "./util";

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

const proxyText = (p: CloudProxy) => (p.mode === "direct" ? "直连 (没有绑定代理)" : `${p.mode} ${p.host ?? ""}${p.port ? `:${p.port}` : ""}`);

// 右栏: 当前账号的身份, 套餐与额度, 出口 IP (可随机换一个可用的), 本账号最近的回复情况。对照云端的信息栏
export function AccountInfo({ gateway, account, quota, onRefreshQuota, runs, onOpenRun }: { gateway: string; account: CloudAccount; quota: CloudAccountQuota | null | undefined; onRefreshQuota: () => void; runs: CloudRun[]; onOpenRun: (r: CloudRun) => void }) {
  const [proxy, setProxy] = useState<CloudProxy | null | undefined>(undefined);
  const [rotating, setRotating] = useState(false);
  useEffect(() => {
    setProxy(undefined);
    void ca.caProxy(gateway, account.id).then(setProxy, () => setProxy(null));
  }, [gateway, account.id]);
  const rotate = async () => {
    setRotating(true);
    try {
      const r = await ca.caRotateProxy(gateway, account.id);
      setProxy(r.proxy);
      toast.success(`已换到 ${proxyText(r.proxy)}${r.removed ? `, 清掉 ${r.removed} 个失效节点` : ""}`);
    } catch (e) {
      err(e);
    } finally {
      setRotating(false);
    }
  };
  const seed = useAvatarSeed(account.id);
  const [batch, setBatch] = useState(0);
  const [picking, setPicking] = useState(false);
  const choices = Array.from({ length: AVATAR_CHOICES }, (_, i) => (batch === 0 && i === 0 ? account.id : `${account.id}#${batch * AVATAR_CHOICES + i}`));
  const mine = runs.filter((r) => r.accountId === account.id).slice(0, 5);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-4">
      <Section title="账号">
        <button type="button" title="换头像" onClick={() => setPicking((v) => !v)} className="self-start rounded-2xl bg-muted/60 p-2 hover:bg-muted">
          <AccountAvatar accountId={account.id} cloudColor={account.avatarColor} size={56} />
        </button>
        {picking && (
          <div className="flex flex-col gap-2 rounded-lg border border-border p-2">
            <div className="grid grid-cols-6 gap-1">
              {choices.map((c) => (
                <button key={c} type="button" aria-label="选这个头像" onClick={() => setAvatarSeed(account.id, c)} className={`rounded-lg p-0.5 hover:bg-muted ${c === seed ? "bg-muted ring-1 ring-primary" : ""}`}>
                  <AvatarFace look={lookOf(c)} size={32} />
                </button>
              ))}
            </div>
            <Button size="sm" variant="ghost" onClick={() => setBatch((b) => b + 1)}>
              <Dices />
              换一批
            </Button>
          </div>
        )}
        <div className="flex flex-col gap-1">
          <span className="flex items-center gap-2 text-sm font-medium text-foreground">
            <span className="min-w-0 truncate">{account.name}</span>
            <Badge variant="outline" dot={statusTone(account.status)}>
              {account.status}
            </Badge>
          </span>
          {account.email && <CopyField value={account.email} size="sm" />}
          <span className="truncate text-[11px] text-muted-foreground">ID {account.id}</span>
          {account.sessionTitle && <span className="truncate text-[11px] text-muted-foreground">当前会话 {account.sessionTitle}</span>}
        </div>
      </Section>
      <Section
        title="套餐与额度"
        action={
          <Button size="icon-xs" variant="ghost" aria-label="刷新额度" onClick={onRefreshQuota}>
            <RefreshCw />
          </Button>
        }
      >
        <AccountQuota q={quota} />
      </Section>
      <Section title="出口 IP">
        <p className="text-xs text-foreground">{proxy === undefined ? "加载中" : proxy === null ? "取不到当前代理" : proxyText(proxy)}</p>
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
              <Badge variant="outline" dot={RUN_TONE[r.status]} live={r.status === "running"}>
                {RUN_TEXT[r.status]}
              </Badge>
            </button>
          ))}
        </Section>
      )}
    </div>
  );
}
