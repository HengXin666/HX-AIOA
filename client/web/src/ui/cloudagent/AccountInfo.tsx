import type { CloudAccount, CloudAccountQuota, CloudProxy, CloudRun } from "@hx-aioa/protocol";
import { Badge } from "@hx/ui/ui/badge";
import { Button } from "@hx/ui/ui/button";
import { CopyField } from "@hx/ui/ui/copy-field";
import { RefreshCw, Shuffle } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { toast } from "sonner";
import * as ca from "../../core/cloud-agent";
import { AVATARS, AvatarImage, setAvatarIndex, useAvatarIndex } from "./Avatar";
import { AccountQuota } from "./Quota";
import { RUN_TEXT, RUN_TONE } from "./runs";
import { err, statusTone, when } from "./util";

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
  const avatar = useAvatarIndex(account.id);
  const [picking, setPicking] = useState(false);
  const mine = runs.filter((r) => r.accountId === account.id).slice(0, 5);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
      <div className="flex flex-col gap-3 rounded-xl border border-border/70 bg-card/60 p-3">
        <div className="flex items-center gap-3">
          <button type="button" title="换头像" onClick={() => setPicking((v) => !v)} className="rounded-full transition-transform hover:scale-105">
            <AvatarImage index={avatar} size={64} />
          </button>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="flex items-center gap-2">
              <span className="min-w-0 truncate text-sm font-semibold text-foreground">{account.name}</span>
              <Badge variant="outline" dot={statusTone(account.status)}>
                {account.status}
              </Badge>
            </span>
            {account.sessionTitle && <span className="truncate text-xs text-muted-foreground">当前会话: {account.sessionTitle}</span>}
            <span className="truncate text-[11px] text-muted-foreground">ID {account.id}</span>
          </div>
        </div>
        {account.email && <CopyField value={account.email} size="sm" />}
        {picking && (
          <div className="grid grid-cols-4 gap-2 rounded-lg bg-muted/50 p-2">
            {AVATARS.map((_, i) => (
              <button key={i} type="button" aria-label={`头像 ${i + 1}`} onClick={() => (setAvatarIndex(account.id, i), setPicking(false))} className={`justify-self-center rounded-full p-0.5 transition-transform hover:scale-110 ${i === avatar ? "ring-2 ring-primary" : ""}`}>
                <AvatarImage index={i} size={48} />
              </button>
            ))}
          </div>
        )}
      </div>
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
