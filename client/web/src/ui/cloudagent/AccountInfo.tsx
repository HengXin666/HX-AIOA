import type { CloudAccount, CloudAccountQuota, CloudProxy, CloudRun } from "@hx-aioa/protocol";
import { Button } from "@hx/ui/ui/button";
import { CopyField } from "@hx/ui/ui/copy-field";
import { Dices, Pencil, RefreshCw, Shuffle } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@hx/ui/ui/popover";
import { type ReactNode, useEffect, useState } from "react";
import * as ca from "../../core/cloud-agent";
import { AVATARS, AvatarImage, setAvatarIndex, useAvatarIndex } from "./Avatar";
import { AccountQuota } from "./Quota";
import { RunStatus, StatusPill } from "./Status";
import { statusTone, when } from "./util";
import { KitLoading } from "../kit";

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
export function AccountInfo({
  gateway,
  account,
  quota,
  onRefreshQuota,
  proxyRev,
  onRotate,
  runs,
  onOpenRun,
}: {
  gateway: string;
  account: CloudAccount;
  quota: CloudAccountQuota | null | undefined;
  onRefreshQuota: () => void;
  proxyRev: number;
  onRotate: () => Promise<void>;
  runs: CloudRun[];
  onOpenRun: (r: CloudRun) => void;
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
  const avatar = useAvatarIndex(account.id);
  const [picking, setPicking] = useState(false);
  const mine = runs.filter((r) => r.accountId === account.id).slice(0, 5);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
      <div className="flex flex-col gap-3 rounded-xl border border-border/70 bg-card/60 p-3">
        <div className="flex items-center gap-3">
          <Popover open={picking} onOpenChange={setPicking}>
            <PopoverTrigger asChild>
              <button type="button" title="点一下换头像" className="group/av relative rounded-full transition-transform hover:scale-105">
                <AvatarImage index={avatar} size={64} />
                <span className="absolute -bottom-0.5 -right-0.5 flex size-5 items-center justify-center rounded-full border border-border bg-background text-muted-foreground opacity-0 shadow-sm transition-opacity group-hover/av:opacity-100 [&_svg]:size-3">
                  <Pencil />
                </span>
              </button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-auto p-2">
              <div className="mb-2 flex items-center justify-between px-1 text-xs text-muted-foreground">
                <span>换个头像 (只存在本机)</span>
                <Button size="icon-xs" variant="ghost" aria-label="随机一个" title="随机一个" onClick={() => setAvatarIndex(account.id, Math.floor(Math.random() * AVATARS.length))}>
                  <Dices />
                </Button>
              </div>
              <div className="grid grid-cols-4 gap-2">
                {AVATARS.map((_, i) => (
                  <button
                    key={i}
                    type="button"
                    aria-label={`头像 ${i + 1}`}
                    onClick={() => (setAvatarIndex(account.id, i), setPicking(false))}
                    className={`rounded-full p-0.5 transition-transform hover:scale-110 ${i === avatar ? "ring-2 ring-primary" : ""}`}
                  >
                    <AvatarImage index={i} size={44} />
                  </button>
                ))}
              </div>
            </PopoverContent>
          </Popover>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="flex items-center gap-2">
              <span className="min-w-0 truncate text-sm font-semibold text-foreground">{account.name}</span>
              <StatusPill tone={statusTone(account.status)}>{account.status}</StatusPill>
            </span>
            {account.sessionTitle && <span className="truncate text-xs text-muted-foreground">当前会话: {account.sessionTitle}</span>}
            <span className="truncate text-[11px] text-muted-foreground">ID {account.id}</span>
          </div>
        </div>
        {account.email && <CopyField value={account.email} size="sm" />}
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
