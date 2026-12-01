import { PROBE_VERSION, type HostCard } from "@hx-aioa/protocol";
import { Label } from "@hx/ui/ui/label";
import { Switch } from "@hx/ui/ui/switch";
import { useState } from "react";
import { toast } from "sonner";
import { useUser } from "../../app/hooks";
import { setProbeAuto } from "../../core/probes";

const TXT_AUTO = "自动更新";
const TXT_AUTO_HINT = "服务端有新版探针时, 这台一上线就自动更新; 新版自检不过会留旧版, 6 小时后再试。";
const TXT_AUTO_LEGACY = "这台是不认远程更新的早期探针, 先在那台机器上跑一次更新命令。";

// 主机详情里的 "自动更新" 开关: 只给主账号; 离线也能设, 上线时生效
export function HostAutoUpdate({ h }: { h: HostCard }) {
  const owner = useUser()?.role === "owner";
  const [busy, setBusy] = useState(false);
  if (!owner) return null;
  const legacy = h.info.pv === undefined;
  const id = `auto-${h.subject}`;
  const flip = async (on: boolean) => {
    setBusy(true);
    try {
      const r = await setProbeAuto(h.subject, on);
      if (!on) toast.success("已关闭自动更新");
      else if (r.sent) toast.success(`已开启自动更新, 正在更新到 v${PROBE_VERSION}`);
      else toast.success("已开启自动更新");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex items-start justify-between gap-4 rounded-lg border p-3">
      <div className="flex min-w-0 flex-col gap-1">
        <Label htmlFor={id}>{TXT_AUTO}</Label>
        <p className="text-xs text-muted-foreground">{legacy ? TXT_AUTO_LEGACY : TXT_AUTO_HINT}</p>
      </div>
      <Switch id={id} checked={h.auto === true} disabled={busy || legacy} onCheckedChange={(c) => void flip(c === true)} />
    </div>
  );
}
